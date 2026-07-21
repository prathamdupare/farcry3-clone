const fs = require('fs');
const glb = fs.readFileSync('public/models/blaster-g.glb');
const magic = glb.readUInt32LE(0);
const jsonLen = glb.readUInt32LE(12);
const jsonStr = glb.toString('utf8', 20, 20 + jsonLen);
console.log(JSON.parse(jsonStr).meshes.map(m => m.name));
