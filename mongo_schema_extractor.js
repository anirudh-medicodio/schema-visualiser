
// mongo_schema_extractor_and_openai.js
// Connects to MongoDB, infers schema, sends to OpenAI, saves Mermaid prompt as prompt.txt

const { MongoClient } = require('mongodb');
const fs = require('fs');
const https = require('https');

const MONGO_URL = '';
const OPENAI_API_KEY = '';
const SAMPLE_SIZE = 20;
const OUTPUT_FILE = 'prompt.txt';

function getType(val) {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  if (val instanceof Date) return 'date';
  return typeof val;
}

function inferSchema(docs) {
  const schema = {};
  for (const doc of docs) {
    for (const key in doc) {
      if (!schema[key]) schema[key] = new Set();
      schema[key].add(getType(doc[key]));
    }
  }
  for (const key in schema) {
    schema[key] = Array.from(schema[key]);
  }
  return schema;
}

async function extractSchema() {
  const client = new MongoClient(MONGO_URL);
  await client.connect();
  const dbName = client.db().databaseName || (await client.db().admin().listDatabases()).databases[0].name;
  const db = client.db(dbName);
  const collections = await db.listCollections().toArray();
  const result = {};
  for (const coll of collections) {
    const docs = await db.collection(coll.name).find({}).limit(SAMPLE_SIZE).toArray();
    result[coll.name] = inferSchema(docs);
  }
  await client.close();
  return result;
}

function sendToOpenAI(schemaJson) {
  return new Promise((resolve, reject) => {
    const prompt = `Given the following MongoDB collection schemas, generate a Mermaid ER diagram. Highlight relationships (e.g., tasks.caseId and documents.caseId reference cases._id):\n\n${JSON.stringify(schemaJson, null, 2)}`;
    const data = JSON.stringify({
      model: "gpt-4o",
      messages: [
        { "role": "system", "content": "You are a helpful assistant that generates Mermaid ER diagram prompts from MongoDB schemas." },
        { "role": "user", "content": prompt }
      ],
      max_tokens: 800
    });
    const options = {
      hostname: 'api.openai.com',
      path: '/v1/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${OPENAI_API_KEY}`
      }
    };
    const req = https.request(options, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          const response = JSON.parse(body);
          const mermaidPrompt = response.choices[0].message.content;
          resolve(mermaidPrompt);
        } catch (e) {
          reject('Error parsing OpenAI response: ' + e + '\n' + body);
        }
      });
    });
    req.on('error', error => reject('Request error: ' + error));
    req.write(data);
    req.end();
  });
}

async function main() {
  try {
    const schema = await extractSchema();
    const mermaidPrompt = await sendToOpenAI(schema);
    fs.writeFileSync(OUTPUT_FILE, mermaidPrompt);
    console.log('Mermaid prompt saved to', OUTPUT_FILE);
  } catch (err) {
    console.error(err);
  }
}

main();
