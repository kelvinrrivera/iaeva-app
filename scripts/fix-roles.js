const fs = require('fs');

const file = __dirname + '/../prisma/seed.ts';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(/role: 'TEAM'/g, "role: 'PROFESSIONAL'");
content = content.replace(/role: "TEAM"/g, 'role: "PROFESSIONAL"');

fs.writeFileSync(file, content, 'utf8');
console.log('Fixed Roles in seed.ts');
