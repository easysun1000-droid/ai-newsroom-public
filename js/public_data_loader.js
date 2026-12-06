const PUBLIC_NEWS_FIELDS = [
  'id', 'title', 'title_ko', 'source', 'url', 'date', 'is_real', 'is_sample',
  'access_type', 'categories', 'summary_ko', 'keywords', 'concepts',
  'whyImportant', 'summary_status', 'summary_locked', 'license',
  'rights_basis_url', 'attribution', 'reconstruction_notice'
];

const PUBLIC_LEVEL_FIELDS = [
  'status', 'summary', 'explanation', 'key_words', 'example',
  'thought_question', 'discussion_question', 'activity_idea'
];

const LEVELS = ['elementary', 'middle', 'high', 'adult', 'senior', 'special'];

export class PublicDataLoadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PublicDataLoadError';
    this.code = code;
  }
}

function sortedKeys(value) {
  return Object.keys(value || {}).sort();
}

function sameKeys(value, expected) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actual = sortedKeys(value);
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

async function sha256Hex(bytes, cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl?.subtle) {
    throw new PublicDataLoadError('HASH_API_UNAVAILABLE', '브라우저의 데이터 무결성 검사 기능을 사용할 수 없습니다.');
  }
  const digest = await cryptoImpl.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function decodeJson(bytes, label) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new PublicDataLoadError('PUBLIC_JSON_INVALID', `${label} 파일 형식이 올바르지 않습니다.`);
  }
}

async function fetchBytes(url, label, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, { cache: 'no-store', credentials: 'same-origin' });
  } catch {
    throw new PublicDataLoadError('PUBLIC_FILE_REQUEST_FAILED', `${label} 파일에 연결할 수 없습니다.`);
  }
  if (!response?.ok) {
    throw new PublicDataLoadError('PUBLIC_FILE_MISSING', `${label} 파일을 찾을 수 없습니다.`);
  }
  return response.arrayBuffer();
}

export function validatePublicSourceSelection(search = '') {
  const source = new URLSearchParams(search).get('source');
  if (source !== null) {
    throw new PublicDataLoadError(
      'UNSUPPORTED_PUBLIC_DATA_SOURCE',
      '공개 뉴스룸에서는 검증된 공개 JSON 데이터만 사용할 수 있습니다.'
    );
  }
}

export function validatePublicBundle(news, levels, manifest) {
  if (!manifest || manifest.schema_version !== 1 || manifest.manifest_type !== 'ai-newsroom-public-snapshot') {
    throw new PublicDataLoadError('MANIFEST_VERSION_UNSUPPORTED', '지원하지 않는 공개 데이터 Manifest입니다.');
  }
  if (!Array.isArray(news)) {
    throw new PublicDataLoadError('PUBLIC_NEWS_SCHEMA_INVALID', '공개 뉴스 데이터 구조가 올바르지 않습니다.');
  }
  if (!levels || typeof levels !== 'object' || Array.isArray(levels) || !levels.items || typeof levels.items !== 'object') {
    throw new PublicDataLoadError('PUBLIC_LEVELS_SCHEMA_INVALID', '공개 교육 콘텐츠 구조가 올바르지 않습니다.');
  }

  const ids = [];
  const urls = [];
  for (const article of news) {
    if (!sameKeys(article, PUBLIC_NEWS_FIELDS)) {
      throw new PublicDataLoadError('PUBLIC_NEWS_FIELD_VIOLATION', '공개 뉴스 허용 필드 계약과 일치하지 않습니다.');
    }
    if (!article.id || article.is_real !== true || article.access_type !== 'free' || article.summary_status !== 'reviewed' || article.summary_locked !== true) {
      throw new PublicDataLoadError('PUBLIC_NEWS_POLICY_VIOLATION', '공개 뉴스 검수 조건과 일치하지 않습니다.');
    }
    if (!Array.isArray(article.summary_ko) || article.summary_ko.length !== 3) {
      throw new PublicDataLoadError('PUBLIC_SUMMARY_SCHEMA_INVALID', '공개 뉴스 요약은 정확히 3문장이어야 합니다.');
    }
    ids.push(article.id);
    urls.push(article.url);
  }
  if (new Set(ids).size !== ids.length || new Set(urls).size !== urls.length) {
    throw new PublicDataLoadError('PUBLIC_DUPLICATE_ARTICLE', '공개 뉴스 ID 또는 URL이 중복됩니다.');
  }

  const levelIds = Object.keys(levels.items);
  if (ids.length !== levelIds.length || ids.some(id => !Object.hasOwn(levels.items, id))) {
    throw new PublicDataLoadError('PUBLIC_NEWS_LEVEL_MISMATCH', '뉴스와 교육 콘텐츠 연결이 일치하지 않습니다.');
  }
  for (const id of levelIds) {
    const levelData = levels.items[id]?.levels;
    if (!levelData || sortedKeys(levelData).join('|') !== [...LEVELS].sort().join('|')) {
      throw new PublicDataLoadError('PUBLIC_SIX_LEVEL_SCHEMA_INVALID', '6개 학습 대상 구조가 올바르지 않습니다.');
    }
    for (const value of Object.values(levelData)) {
      if (!sameKeys(value, PUBLIC_LEVEL_FIELDS) || value.status !== 'reviewed') {
        throw new PublicDataLoadError('PUBLIC_LEVEL_FIELD_VIOLATION', '공개 교육 콘텐츠 허용 필드 계약과 일치하지 않습니다.');
      }
    }
  }

  const counts = manifest.counts || {};
  const levelCount = levelIds.reduce((total, id) => total + Object.keys(levels.items[id].levels).length, 0);
  if (counts.public_news !== news.length || counts.public_level_records !== levelIds.length || counts.public_level_contents !== levelCount) {
    throw new PublicDataLoadError('PUBLIC_COUNT_MISMATCH', 'Manifest와 공개 데이터 건수가 일치하지 않습니다.');
  }
  return true;
}

export async function loadVerifiedPublicData({
  manifestUrl = './data/export_manifest.json',
  locationSearch = globalThis.location?.search || '',
  fetchImpl = globalThis.fetch,
  cryptoImpl = globalThis.crypto
} = {}) {
  validatePublicSourceSelection(locationSearch);
  if (typeof fetchImpl !== 'function') {
    throw new PublicDataLoadError('FETCH_API_UNAVAILABLE', '공개 데이터를 불러오는 기능을 사용할 수 없습니다.');
  }

  const manifestBytes = await fetchBytes(manifestUrl, '공개 데이터 Manifest', fetchImpl);
  const manifest = decodeJson(manifestBytes, '공개 데이터 Manifest');
  if (!manifest || manifest.schema_version !== 1 || manifest.manifest_type !== 'ai-newsroom-public-snapshot') {
    throw new PublicDataLoadError('MANIFEST_VERSION_UNSUPPORTED', '지원하지 않는 공개 데이터 Manifest입니다.');
  }
  const files = manifest.files || {};
  for (const name of ['news.json', 'level_explanations.json']) {
    if (!/^[a-f0-9]{64}$/.test(files[name]?.sha256 || '')) {
      throw new PublicDataLoadError('MANIFEST_FILE_HASH_INVALID', 'Manifest의 공개 파일 해시가 올바르지 않습니다.');
    }
  }

  const baseUrl = new URL('.', new URL(manifestUrl, globalThis.location?.href || 'http://localhost/'));
  const newsBytes = await fetchBytes(new URL('news.json', baseUrl).href, '공개 뉴스', fetchImpl);
  const levelBytes = await fetchBytes(new URL('level_explanations.json', baseUrl).href, '공개 교육 콘텐츠', fetchImpl);
  const [newsHash, levelHash] = await Promise.all([
    sha256Hex(newsBytes, cryptoImpl),
    sha256Hex(levelBytes, cryptoImpl)
  ]);
  if (newsHash !== files['news.json'].sha256 || levelHash !== files['level_explanations.json'].sha256) {
    throw new PublicDataLoadError('PUBLIC_FILE_HASH_MISMATCH', '공개 데이터 파일의 무결성 검증에 실패했습니다.');
  }

  const news = decodeJson(newsBytes, '공개 뉴스');
  const levels = decodeJson(levelBytes, '공개 교육 콘텐츠');
  validatePublicBundle(news, levels, manifest);
  return { news, levels, manifest };
}

export const PUBLIC_DATA_CONTRACT = Object.freeze({
  newsFields: [...PUBLIC_NEWS_FIELDS],
  levelFields: [...PUBLIC_LEVEL_FIELDS],
  levels: [...LEVELS]
});
