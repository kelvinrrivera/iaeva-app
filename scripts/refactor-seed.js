const fs = require('fs');

const replacements = [
  { from: /BARBERSHOP/g, to: 'DENTAL_CLINIC' },
  { from: /BEAUTY_SALON/g, to: 'AESTHETIC_CENTER' },
  { from: /HYBRID/g, to: 'THERAPY_CENTER' },
  { from: /HAIRCUT/g, to: 'CONSULTATION' },
  { from: /BEARD/g, to: 'TREATMENT' },
  { from: /COLOR/g, to: 'CHECKUP' },
  { from: /STYLING/g, to: 'CLEANING' },
  { from: /FACIAL/g, to: 'PROCEDURE' },
];

const file = __dirname + '/../prisma/seed.ts';
let content = fs.readFileSync(file, 'utf8');

replacements.forEach(r => {
  content = content.replace(r.from, r.to);
});

fs.writeFileSync(file, content, 'utf8');
console.log('Updated seed.ts');
