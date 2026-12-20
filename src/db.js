// Inquiries from the trip form -> data/inquiries.json
const path = require('path');
const createStore = require('./store');

module.exports = createStore(process.env.DB_FILE || path.join(__dirname, '..', 'data', 'inquiries.json'), { status: 'new' });
