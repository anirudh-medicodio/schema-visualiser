
// mongo_schema_extractor_and_openai.js
// Connects to MongoDB, infers schema, sends to OpenAI, saves Mermaid prompt as prompt.txt

const { MongoClient } = require('mongodb');
const fs = require('fs');
// Use the official Google Generative AI SDK
const { GoogleGenerativeAI } = require('@google/generative-ai');

const MONGO_URL = 'db url here';
const SAMPLE_SIZE = 20;
const GEMINI_API_KEY = 'api key here';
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
  const samples = {};
  // First, sample documents and _id values for each collection
  for (const coll of collections) {
    const docs = await db.collection(coll.name).find({}).limit(SAMPLE_SIZE).toArray();
    result[coll.name] = inferSchema(docs);
    samples[coll.name] = docs;
  }
  // Build a map of collection name to set of _id values
  const idMap = {};
  for (const coll in samples) {
    idMap[coll] = new Set(samples[coll].map(doc => String(doc._id)));
  }
  // Detect references
  const relationships = [];
  for (const [coll, docs] of Object.entries(samples)) {
    for (const doc of docs) {
      for (const field in doc) {
        if ((field.endsWith('Id') || field.endsWith('_id')) && field !== '_id' && doc[field]) {
          const value = String(doc[field]);
          for (const [targetColl, ids] of Object.entries(idMap)) {
            if (targetColl !== coll && ids.has(value)) {
              relationships.push({
                from: coll,
                field,
                to: targetColl,
                toField: '_id'
              });
            }
          }
        }
      }
    }
  }
  await client.close();
  console.log('Extracted schema for database:', result);
  console.log('Detected relationships:', relationships);
  return { schema: result, relationships };
}



async function sendToGemini(schemaJson) {
  const prompt = `Given the following MongoDB collection schemas, generate a Mermaid ER diagram. Highlight relationships (e.g., tasks.caseId and documents.caseId reference cases._id):\n\n${JSON.stringify(schemaJson, null, 2)}`;
  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  const result = await model.generateContent(prompt);
  // The SDK returns a response with a candidates array
  const mermaidPrompt = result.response.candidates && result.response.candidates[0] && result.response.candidates[0].content && result.response.candidates[0].content.parts[0].text;
  if (mermaidPrompt) {
    return mermaidPrompt;
  } else {
    throw new Error('No valid response from Gemini. Full response: ' + JSON.stringify(result.response));
  }
}

async function main() {
  try {
    const { schema, relationships } = await extractSchema();
    let relText = '';
    if (relationships.length > 0) {
      relText = '\nDetected relationships:';
      for (const rel of relationships) {
        relText += `\n- ${rel.from}.${rel.field} references ${rel.to}.${rel.toField}`;
      }
    }
    const mermaidPrompt = await sendToGemini({ schema, relationships });
    fs.writeFileSync(OUTPUT_FILE, mermaidPrompt + relText);
    console.log('Mermaid prompt saved to', OUTPUT_FILE);
  } catch (err) {
    console.error(err);
  }
}

main();
