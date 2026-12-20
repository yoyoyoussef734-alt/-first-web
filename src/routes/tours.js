const express = require('express');
const content = require('../content');

const router = express.Router();

// Public: the published tours, in the shape the website reads.
router.get('/', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json(content.exportPublic());
});

module.exports = router;
