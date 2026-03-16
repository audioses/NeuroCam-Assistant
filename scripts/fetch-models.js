require('dotenv').config();

const apiKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY;

if (!apiKey) {
  console.error('API key not found. Set EXPO_PUBLIC_GEMINI_API_KEY in your environment or .env file');
  process.exit(1);
}

const endpoints = [
  'https://generativelanguage.googleapis.com/v1beta/models',
  'https://generativelanguage.googleapis.com/v1alpha/models'
];

async function fetchModels(endpoint) {
  try {
    const response = await fetch(`${endpoint}?key=${apiKey}`);
    if (!response.ok) {
      console.error(`Error fetching from ${endpoint}: ${response.status} ${response.statusText}`);
      return null;
    }
    const data = await response.json();
    return data.models || [];
  } catch (error) {
    console.error(`Error fetching from ${endpoint}: ${error.message}`);
    return null;
  }
}

async function main() {
  for (const endpoint of endpoints) {
    console.log(`Fetching from ${endpoint}...`);
    const models = await fetchModels(endpoint);
    if (models) {
      console.log(`Models from ${endpoint}:`);
      models.forEach(model => {
        console.log(`- ${model.name}: ${model.description || 'No description'}`);
        // Check if supports bidiGenerateContent
        if (model.supportedGenerationMethods && model.supportedGenerationMethods.includes('bidiGenerateContent')) {
          console.log(`  Supports bidiGenerateContent: Yes`);
        } else {
          console.log(`  Supports bidiGenerateContent: No`);
        }
      });
    } else {
      console.log(`Failed to fetch from ${endpoint}`);
    }
    console.log('');
  }
}

main();