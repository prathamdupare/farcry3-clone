import * as fs from 'fs';
const text = fs.readFileSync('public/models/manifest.json', 'utf8');
console.log(text);
