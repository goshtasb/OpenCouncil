'use strict';
// Copies the office page into dist. Node, so `npm run build` works on Windows.
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'src', 'office', 'public');
const dest = path.join(__dirname, '..', 'dist', 'office', 'public');
fs.mkdirSync(dest, { recursive: true });
fs.cpSync(src, dest, { recursive: true });
