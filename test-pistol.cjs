const fs = require('fs');
const glb = fs.readFileSync('public/models/blaster-d.glb');
const jsonLen = glb.readUInt32LE(12);
const jsonStr = glb.toString('utf8', 20, 20 + jsonLen);
const data = JSON.parse(jsonStr);
console.log(data.meshes.map(m => m.name));
console.log(data.accessors[0].max);
