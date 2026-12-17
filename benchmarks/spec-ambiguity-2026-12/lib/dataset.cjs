'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_FILE = path.join(__dirname, '..', 'dataset', 'issues.json');

function loadDataset(file = process.env.DATASET_FILE || DEFAULT_FILE) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const issues = doc.issues || [];
  const only = (process.env.ISSUES || '').split(/[\s,]+/).filter(Boolean);
  const selected = only.length ? issues.filter(issue => only.includes(issue.id)) : issues;
  return { file, doc, issues: selected, all: issues };
}

module.exports = { loadDataset, DEFAULT_FILE };
