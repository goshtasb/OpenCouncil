'use strict';
// Mechanical extraction of maintainer clarifying questions.
// The rules are frozen in selection/protocol.md. Do not tune them to a result.

const CODE_FENCE = /```[\s\S]*?```/g;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const QUESTION = /[^?\n]{15,}\?(?!\w)/g;

const PROCESS_QUESTION = [
  /\b(rebase|squash|sign-?off|signed-off|dco\b|cla\b)/i,
  /\b(may i|can i|could i|shall i)\b.{0,60}\b(pr\b|pull request|take this|work on (this|it))/i,
  /\bany (update|progress|news)\b/i,
  /^(thanks|thank you|thx|lgtm|nit|ping|bump)\b/i,
  /^\/[a-z]/i,
  /^@[\w-]+\??$/i
];

function cleanComment(body) {
  const noFence = String(body || '').replace(CODE_FENCE, ' ');
  const noComment = noFence.replace(HTML_COMMENT, ' ');
  const lines = noComment.split(/\r?\n/).filter(line => !/^\s*>/.test(line));
  return lines.join('\n').replace(/[ \t]+/g, ' ');
}

function isProcessQuestion(text) {
  return PROCESS_QUESTION.some(re => re.test(text.trim()));
}

/** Question sentences, in order, exact slices of the cleaned comment. */
function questionsInComment(body) {
  const cleaned = cleanComment(body);
  const found = [];
  const seen = new Set();
  for (const match of cleaned.matchAll(QUESTION)) {
    const text = match[0].replace(/\s+/g, ' ').trim();
    if (text.length < 16) continue;
    if (!/[A-Za-z]/.test(text)) continue;
    if (isProcessQuestion(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(text);
  }
  return found;
}

function cleanIssueBody(body) {
  return String(body || '').replace(HTML_COMMENT, ' ').replace(/\s+/g, ' ').trim();
}

const CODE_FILE = /\.(py|pyi|js|jsx|mjs|cjs|ts|tsx|go|rs|vue|svelte)$/i;

function hasCodeFile(paths) {
  return (paths || []).some(p => CODE_FILE.test(String(p || '')));
}

module.exports = {
  cleanComment,
  cleanIssueBody,
  questionsInComment,
  isProcessQuestion,
  hasCodeFile,
  CODE_FILE
};
