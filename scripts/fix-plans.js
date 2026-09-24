const fs = require('fs');

const file = __dirname + '/../prisma/seed.ts';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(/'FREE'/g, "'SOLO'");
content = content.replace(/'PROFESSIONAL'/g, "'TEAM'");
content = content.replace(/'ENTERPRISE'/g, "'BUSINESS'");
content = content.replace(/"FREE"/g, '"SOLO"');
content = content.replace(/"PROFESSIONAL"/g, '"TEAM"');
content = content.replace(/"ENTERPRISE"/g, '"BUSINESS"');

fs.writeFileSync(file, content, 'utf8');
console.log('Fixed Plans in seed.ts');
