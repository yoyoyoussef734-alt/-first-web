const fs = require('fs');
const path = require('path');

const target = process.env.IMAGES_DIR;
if (target) {
  const source = path.join(__dirname, '..', 'public', 'images');

  function copyMissing(from, to) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const sourcePath = path.join(from, entry.name);
      const targetPath = path.join(to, entry.name);
      if (entry.isDirectory()) copyMissing(sourcePath, targetPath);
      else if (!fs.existsSync(targetPath)) fs.copyFileSync(sourcePath, targetPath);
    }
  }

  copyMissing(source, path.resolve(target));
}
