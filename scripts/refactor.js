const fs = require('fs');
const path = require('path');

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

const walk = (dir) => {
  let results = [];
  const list = fs.readdirSync(dir);
  list.forEach((file) => {
    file = path.join(dir, file);
    const stat = fs.statSync(file);
    if (stat && stat.isDirectory()) {
      if (!file.includes('node_modules') && !file.includes('.git') && !file.includes('.next') && !file.includes('prisma')) {
        results = results.concat(walk(file));
      }
    } else {
      if (
        file.endsWith('.ts') || 
        file.endsWith('.tsx') || 
        file.endsWith('.md') || 
        file.endsWith('.json') || 
        file.endsWith('.txt') ||
        file.endsWith('.sh')
      ) {
        if (!file.includes('refactor.js') && !file.includes('pnpm-lock.yaml') && !file.includes('package-lock.json')) {
          results.push(file);
        }
      }
    }
  });
  return results;
};

const files = walk(__dirname + '/..');

files.forEach(file => {
  let content = fs.readFileSync(file, 'utf8');
  let changed = false;
  replacements.forEach(r => {
    if (content.match(r.from)) {
      content = content.replace(r.from, r.to);
      changed = true;
    }
  });
  if (changed) {
    fs.writeFileSync(file, content, 'utf8');
    console.log('Updated enum in', file);
  }
});
