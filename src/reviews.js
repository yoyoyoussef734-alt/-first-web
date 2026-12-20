// Visitor reviews -> data/reviews.json (status: pending | approved | rejected)
const path = require('path');
const createStore = require('./store');

module.exports = createStore(process.env.REVIEWS_FILE || path.join(__dirname, '..', 'data', 'reviews.json'), { status: 'pending' });
