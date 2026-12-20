// Tiny file-based store (no compiling needed). Used for inquiries and reviews.
const fs = require('fs');
const path = require('path');

module.exports = function createStore(file, defaults = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });

  let rows = [];
  try {
    rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error('Cannot read ' + file + ': ' + err.message); // never overwrite a damaged file
  }

  function save() {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(rows, null, 2));
    fs.renameSync(tmp, file);
  }

  return {
    list: () => [...rows].sort((a, b) => b.id - a.id),
    add(item) {
      const row = { id: rows.reduce((m, r) => Math.max(m, r.id), 0) + 1, created: new Date().toISOString(), ...defaults, ...item };
      rows.push(row);
      save();
      return row;
    },
    setStatus(id, status) {
      const r = rows.find((x) => x.id === id);
      if (r) { r.status = status; save(); }
    },
    remove(id) {
      rows = rows.filter((x) => x.id !== id);
      save();
    },
  };
};
