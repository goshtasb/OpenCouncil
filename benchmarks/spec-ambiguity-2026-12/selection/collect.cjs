'use strict';
// Walk the protocol in selection/protocol.md and write dataset/issues.json.
// Re-running resumes from search-pages.json and walk.jsonl. It does not reorder accepts.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { cleanComment, cleanIssueBody, questionsInComment, hasCodeFile } = require('./gold.cjs');

const BENCH = path.join(__dirname, '..');
const SEL = __dirname;
const DATASET = path.join(BENCH, 'dataset');
const TARGET = 30;
const MAX_PER_REPO = 6;
const LANGUAGES = new Set(['TypeScript', 'JavaScript', 'Python', 'Go', 'Rust']);
const LIST_REPO = /awesome|interview|roadmap|free-programming-books|build-your-own|cheatsheet|system-design-primer|public-apis|project-based-learning|coding-interview/i;
const ROOT_FILES = {
  TypeScript: ['package.json'],
  JavaScript: ['package.json'],
  Python: ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt'],
  Go: ['go.mod'],
  Rust: ['Cargo.toml']
};

const PHASES = [
  { id: 'A', comments: '2..12', closed: '2025-06-01..2026-09-30', pages: [1, 2, 3, 4], repoPage: 1 },
  { id: 'B', comments: '2..25', closed: '2025-06-01..2026-09-30', pages: [1, 2], repoPage: 1 },
  { id: 'C', comments: '2..12', closed: '2024-01-01..2026-09-30', pages: [1, 2], repoPage: 1 },
  { id: 'D', comments: '2..12', closed: '2025-06-01..2026-09-30', pages: [1, 2, 3, 4], repoPage: 2 }
];

function gh(args, { paginate = false } = {}) {
  const prefix = paginate ? ['api', '--paginate'] : ['api'];
  const out = execFileSync('gh', [...prefix, ...args], {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    timeout: 120000
  });
  return out;
}

function ghJson(args) {
  return JSON.parse(gh(args));
}

function sleep(ms) {
  execFileSync('sleep', [String(ms / 1000)]);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function appendJsonl(file, value) {
  fs.appendFileSync(file, JSON.stringify(value) + '\n');
}

function loadWalk(file) {
  const decided = new Map();
  if (!fs.existsSync(file)) return decided;
  for (const line of fs.readFileSync(file, 'utf8').split(/\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    decided.set(row.key, row);
  }
  return decided;
}

function isBot(login, typename) {
  if (typename === 'Bot') return true;
  const name = String(login || '');
  return /\[bot\]$/i.test(name) || /-bot$/i.test(name);
}

function rootHasBuildFile(fullName, language) {
  let entries;
  try {
    entries = ghJson(['repos/' + fullName + '/contents/']);
  } catch (err) {
    return { ok: false, reason: 'contents_failed', detail: String(err.message || err).slice(0, 180) };
  }
  if (!Array.isArray(entries)) return { ok: false, reason: 'contents_not_a_directory' };
  const names = new Set(entries.map(entry => entry.name));
  const wanted = ROOT_FILES[language] || [];
  const hit = wanted.find(name => names.has(name));
  return hit ? { ok: true, file: hit } : { ok: false, reason: 'no_build_file', wanted };
}

function keepRepo(repo) {
  if (!repo || repo.private) return { ok: false, reason: 'private_or_missing' };
  if (!repo.has_issues) return { ok: false, reason: 'issues_disabled' };
  if (repo.archived) return { ok: false, reason: 'archived' };
  if (repo.fork) return { ok: false, reason: 'fork' };
  if (repo.mirror_url) return { ok: false, reason: 'mirror' };
  if (!LANGUAGES.has(repo.language)) return { ok: false, reason: 'language', language: repo.language };
  const blob = `${repo.full_name}\n${repo.description || ''}`;
  if (LIST_REPO.test(blob)) return { ok: false, reason: 'list_repo' };
  const root = rootHasBuildFile(repo.full_name, repo.language);
  if (!root.ok) return { ok: false, reason: root.reason, detail: root.detail || root.wanted };
  return { ok: true, build_file: root.file };
}

function loadRepoFrame(page) {
  const cache = path.join(SEL, `repo-search-page-${page}.json`);
  if (fs.existsSync(cache)) return readJson(cache, null);
  const data = ghJson([
    '-X', 'GET',
    'search/repositories',
    '-f', 'q=stars:>30000 archived:false fork:false is:public',
    '-f', 'sort=stars',
    '-f', 'order=desc',
    '-f', 'per_page=50',
    '-f', `page=${page}`
  ]);
  writeJson(cache, data);
  return data;
}

function keptRepos(page) {
  const frameFile = path.join(SEL, `repos-page-${page}.json`);
  if (fs.existsSync(frameFile)) return readJson(frameFile, []).kept;
  const data = loadRepoFrame(page);
  const kept = [];
  const dropped = [];
  for (const repo of data.items || []) {
    const decision = keepRepo(repo);
    const row = {
      full_name: repo.full_name,
      stars: repo.stargazers_count,
      language: repo.language,
      description: repo.description,
      ...decision
    };
    if (decision.ok) kept.push(row);
    else dropped.push(row);
    process.stderr.write(`repo ${repo.full_name} ${decision.ok ? 'keep' : decision.reason}\n`);
  }
  const record = { page, queried_at: new Date().toISOString(), kept, dropped };
  writeJson(frameFile, record);
  return kept;
}

function searchPage(repo, phase, page) {
  const pagesFile = path.join(SEL, 'search-pages.json');
  const saved = readJson(pagesFile, { pages: [] });
  const found = saved.pages.find(item => item.repo === repo && item.phase === phase.id && item.page === page);
  if (found) return found;
  const q = `repo:${repo} is:issue is:closed linked:pr comments:${phase.comments} closed:${phase.closed}`;
  let data;
  try {
    data = ghJson([
      '-X', 'GET',
      'search/issues',
      '-f', `q=${q}`,
      '-f', 'sort=created',
      '-f', 'order=asc',
      '-f', 'per_page=50',
      '-f', `page=${page}`
    ]);
  } catch (err) {
    const message = String(err.stderr || err.message || err);
    if (/rate limit/i.test(message)) {
      process.stderr.write('search rate limit, sleeping 60s\n');
      sleep(60000);
      data = ghJson([
        '-X', 'GET',
        'search/issues',
        '-f', `q=${q}`,
        '-f', 'sort=created',
        '-f', 'order=asc',
        '-f', 'per_page=50',
        '-f', `page=${page}`
      ]);
    } else {
      throw err;
    }
  }
  const record = {
    repo,
    phase: phase.id,
    page,
    query: q,
    total_count: data.total_count,
    numbers: (data.items || []).map(item => item.number)
  };
  saved.pages.push(record);
  writeJson(pagesFile, saved);
  sleep(2100);
  return record;
}

const ISSUE_QUERY = `
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      number
      title
      body
      url
      state
      stateReason
      createdAt
      closedAt
      lastEditedAt
      author { login __typename }
      comments(first: 100) {
        pageInfo { hasNextPage }
        nodes {
          url
          createdAt
          body
          authorAssociation
          author { login __typename }
        }
      }
      timelineItems(first: 100, itemTypes: [CROSS_REFERENCED_EVENT, CLOSED_EVENT]) {
        pageInfo { hasNextPage }
        nodes {
          __typename
          ... on CrossReferencedEvent {
            source {
              __typename
              ... on PullRequest {
                number
                url
                createdAt
                mergedAt
                merged
                repository { nameWithOwner }
                files(first: 30) { nodes { path } }
              }
            }
          }
          ... on ClosedEvent {
            createdAt
            closer {
              __typename
              ... on PullRequest {
                number
                url
                createdAt
                mergedAt
                merged
                repository { nameWithOwner }
                files(first: 30) { nodes { path } }
              }
            }
          }
        }
      }
    }
  }
}`;

function fetchIssue(fullName, number) {
  const [owner, name] = fullName.split('/');
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const data = ghJson([
        'graphql',
        '-f', `query=${ISSUE_QUERY}`,
        '-f', `owner=${owner}`,
        '-f', `name=${name}`,
        '-F', `number=${number}`
      ]);
      if (data.errors) throw new Error(JSON.stringify(data.errors).slice(0, 300));
      return data.data.repository.issue;
    } catch (err) {
      lastErr = err;
      const message = String(err.stderr || err.message || err);
      const wait = /rate limit/i.test(message) ? 60000 : 2000 * attempt;
      process.stderr.write(`graphql retry ${attempt} ${fullName}#${number}: ${message.slice(0, 160)}\n`);
      sleep(wait);
    }
  }
  throw lastErr;
}

function qualifyingPull(pr, repo) {
  if (!pr || pr.__typename && pr.__typename !== 'PullRequest') return false;
  if (!pr.merged || !pr.mergedAt || !pr.createdAt) return false;
  if (!pr.repository || pr.repository.nameWithOwner !== repo) return false;
  const paths = (pr.files && pr.files.nodes || []).map(file => file.path);
  return hasCodeFile(paths);
}

function implementationPull(issue, repo) {
  const nodes = (issue.timelineItems && issue.timelineItems.nodes) || [];
  const closers = [];
  const crosses = [];
  for (const node of nodes) {
    if (node.__typename === 'ClosedEvent' && qualifyingPull(node.closer, repo)) closers.push(node.closer);
    if (node.__typename === 'CrossReferencedEvent' && qualifyingPull(node.source, repo)) {
      if (node.source.mergedAt <= issue.closedAt) crosses.push(node.source);
    }
  }
  if (closers.length) return closers[closers.length - 1];
  crosses.sort((a, b) => a.mergedAt < b.mergedAt ? 1 : a.mergedAt > b.mergedAt ? -1 : 0);
  return crosses[0] || null;
}

function goldFrom(issue, pull) {
  const author = issue.author && issue.author.login;
  const gold = [];
  for (const comment of (issue.comments && issue.comments.nodes) || []) {
    if (!comment || !comment.author) continue;
    if (isBot(comment.author.login, comment.author.__typename)) continue;
    if (!['OWNER', 'MEMBER', 'COLLABORATOR'].includes(comment.authorAssociation)) continue;
    if (comment.author.login === author) continue;
    if (!(comment.createdAt < pull.createdAt)) continue;
    if (!(comment.createdAt < issue.closedAt)) continue;
    for (const question of questionsInComment(comment.body)) {
      gold.push({
        comment_url: comment.url,
        comment_id: (comment.url.match(/issuecomment-(\d+)/) || [])[1] || '',
        author: comment.author.login,
        author_association: comment.authorAssociation,
        created_at: comment.createdAt,
        question
      });
    }
  }
  return gold;
}

function consider(repo, number) {
  const issue = fetchIssue(repo, number);
  if (!issue) return { decision: 'reject', reason: 'missing' };
  if (issue.timelineItems && issue.timelineItems.pageInfo && issue.timelineItems.pageInfo.hasNextPage) {
    return { decision: 'reject', reason: 'timeline_truncated' };
  }
  if (issue.comments && issue.comments.pageInfo && issue.comments.pageInfo.hasNextPage) {
    return { decision: 'reject', reason: 'comments_truncated' };
  }
  if (issue.stateReason !== 'COMPLETED') return { decision: 'reject', reason: 'not_completed', state_reason: issue.stateReason };
  const body = issue.body || '';
  const cleanedLen = cleanIssueBody(body).length;
  if (cleanedLen < 200) return { decision: 'reject', reason: 'body_short', cleaned_len: cleanedLen };
  if (cleanedLen > 20000) return { decision: 'reject', reason: 'body_long', cleaned_len: cleanedLen };
  const pull = implementationPull(issue, repo);
  if (!pull) return { decision: 'reject', reason: 'no_code_pr' };
  const gold = goldFrom(issue, pull);
  if (!gold.length) return { decision: 'reject', reason: 'no_gold' };
  const earliest = gold.map(item => item.created_at).sort()[0];
  if (issue.lastEditedAt && !(issue.lastEditedAt < earliest)) {
    return { decision: 'reject', reason: 'edited_after_question', last_edited_at: issue.lastEditedAt };
  }
  const codePaths = ((pull.files && pull.files.nodes) || []).map(file => file.path).filter(p => hasCodeFile([p]));
  return {
    decision: 'accept',
    reason: 'accept',
    record: {
      repo,
      issue_number: issue.number,
      url: issue.url,
      title: issue.title,
      body,
      issue_text: `# ${issue.title}\n\n${body}`,
      created_at: issue.createdAt,
      closed_at: issue.closedAt,
      last_edited_at: issue.lastEditedAt,
      issue_author: issue.author && issue.author.login,
      gold_questions: gold,
      implementation: {
        pr_url: pull.url,
        pr_number: pull.number,
        created_at: pull.createdAt,
        merged_at: pull.mergedAt,
        code_file: codePaths[0] || ''
      }
    }
  };
}

function verify(record) {
  const issue = ghJson([`repos/${record.repo}/issues/${record.issue_number}`]);
  if (issue.title !== record.title) {
    throw new Error(`${record.url} title mismatch`);
  }
  if ((issue.body || '') !== record.body) {
    throw new Error(`${record.url} body mismatch on REST re-fetch`);
  }
  const comments = [];
  for (const gold of record.gold_questions) {
    if (!gold.comment_id) throw new Error(`${record.url} gold missing comment id`);
    const comment = ghJson([`repos/${record.repo}/issues/comments/${gold.comment_id}`]);
    const needle = gold.question.replace(/\s+/g, ' ');
    const raw = String(comment.body || '').replace(/\s+/g, ' ');
    const cleaned = cleanComment(comment.body).replace(/\s+/g, ' ');
    if (!raw.includes(needle) && !cleaned.includes(needle)) {
      throw new Error(`${gold.comment_url} does not contain the gold question`);
    }
    if (!String(comment.html_url || '').includes(gold.comment_id)) {
      throw new Error(`${gold.comment_url} html_url mismatch`);
    }
    comments.push({ comment_id: gold.comment_id, http: 200, html_url: comment.html_url });
  }
  return { url: record.url, http: 200, title_match: true, comments };
}

function acceptedFromWalk(decided) {
  const rows = [];
  for (const row of decided.values()) {
    if (row.decision === 'accept' && row.record) rows.push(row);
  }
  rows.sort((a, b) => a.accepted_index - b.accepted_index);
  return rows;
}

function main() {
  fs.mkdirSync(SEL, { recursive: true });
  const walkFile = path.join(SEL, 'walk.jsonl');
  const decided = loadWalk(walkFile);
  let accepted = acceptedFromWalk(decided);
  const perRepo = new Map();
  for (const row of accepted) {
    perRepo.set(row.record.repo, (perRepo.get(row.record.repo) || 0) + 1);
  }
  process.stderr.write(`resume accepts=${accepted.length} decided=${decided.size}\n`);

  const finish = () => {
    if (accepted.length !== TARGET) {
      throw new Error(`expected ${TARGET} accepts, have ${accepted.length}`);
    }
    const issues = accepted.map((row, index) => ({
      id: String(index + 1).padStart(2, '0'),
      ...row.record
    }));
    const verified = [];
    for (const issue of issues) {
      process.stderr.write(`verify ${issue.id} ${issue.url}\n`);
      verified.push({ id: issue.id, ...verify(issue) });
      sleep(150);
    }
    writeJson(path.join(DATASET, 'issues.json'), {
      protocol: 'spec-ambiguity-2026-12.1',
      collected_at: new Date().toISOString(),
      protocol_file: 'selection/protocol.md',
      count: issues.length,
      max_per_repo: MAX_PER_REPO,
      issues
    });
    writeJson(path.join(SEL, 'verified.json'), {
      checked_at: new Date().toISOString(),
      method: 'REST re-fetch of each issue and each gold comment via gh api',
      count: verified.length,
      ok: verified.every(item => item.http === 200 && item.title_match && item.comments.every(c => c.http === 200)),
      items: verified
    });
    const counts = {};
    for (const issue of issues) counts[issue.repo] = (counts[issue.repo] || 0) + 1;
    writeJson(path.join(SEL, 'summary.json'), { count: issues.length, per_repo: counts });
    process.stderr.write(`wrote ${issues.length} issues\n`);
  };

  const datasetFile = path.join(DATASET, 'issues.json');
  const verifiedFile = path.join(SEL, 'verified.json');
  if (accepted.length >= TARGET && fs.existsSync(datasetFile) && fs.existsSync(verifiedFile)) {
    process.stderr.write('dataset already written\n');
    return;
  }
  if (accepted.length >= TARGET) {
    finish();
    return;
  }

  for (const phase of PHASES) {
    const repos = keptRepos(phase.repoPage);
    for (const page of phase.pages) {
      for (const repo of repos) {
        if ((perRepo.get(repo.full_name) || 0) >= MAX_PER_REPO) continue;
        const found = searchPage(repo.full_name, phase, page);
        for (const number of found.numbers) {
          if (accepted.length >= TARGET) break;
          if ((perRepo.get(repo.full_name) || 0) >= MAX_PER_REPO) break;
          const key = `${repo.full_name}#${number}`;
          if (decided.has(key)) continue;
          let outcome;
          try {
            outcome = consider(repo.full_name, number);
          } catch (err) {
            outcome = { decision: 'reject', reason: 'api_error', detail: String(err.message || err).slice(0, 240) };
          }
          const row = {
            key,
            phase: phase.id,
            page,
            decision: outcome.decision,
            reason: outcome.reason
          };
          if (outcome.decision === 'accept') {
            accepted.push(row);
            row.accepted_index = accepted.length;
            row.record = outcome.record;
            perRepo.set(repo.full_name, (perRepo.get(repo.full_name) || 0) + 1);
            process.stderr.write(`ACCEPT ${accepted.length}/${TARGET} ${key} gold=${outcome.record.gold_questions.length}\n`);
          } else {
            if (outcome.detail) row.detail = outcome.detail;
            if (outcome.state_reason) row.state_reason = outcome.state_reason;
            process.stderr.write(`reject ${key} ${outcome.reason}\n`);
          }
          appendJsonl(walkFile, row);
          decided.set(key, row);
          sleep(120);
        }
        if (accepted.length >= TARGET) break;
      }
      if (accepted.length >= TARGET) break;
    }
    if (accepted.length >= TARGET) break;
  }
  finish();
}

main();
