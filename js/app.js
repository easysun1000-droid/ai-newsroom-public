import { loadVerifiedPublicData, PublicDataLoadError } from './public_data_loader.js';
import {
  TTS_RATES,
  buildEducationSpeechText,
  buildNewsSpeechText,
  chooseLocalKoreanVoice,
  deriveTtsControlState,
  normalizeFontSize,
  normalizeTtsRate
} from './accessibility.js';

const grid = document.getElementById('newsGrid');
const pagination = document.getElementById('loadMoreWrap');
const categorySelect = document.getElementById('categorySelect');
const dateRangeSelect = document.getElementById('dateRangeSelect');
const searchInput = document.getElementById('searchInput');
const resultCount = document.getElementById('resultCount');
const resetFiltersButton = document.getElementById('resetFilters');
const activeFilters = document.getElementById('activeFilters');
const favoritesFilter = document.getElementById('favoritesFilter');
const favoriteCount = document.getElementById('favoriteCount');
const sidebarSelectionSummary = document.getElementById('sidebarSelectionSummary');
const filterSidebar = document.getElementById('filterSidebar');
const filterToggle = document.getElementById('filterToggle');
const filterPanelContent = document.getElementById('filterPanelContent');
const detailDialog = document.getElementById('newsDetailDialog');
const detailContent = document.getElementById('detailContent');
const detailClose = document.getElementById('detailClose');

const params = new URLSearchParams(window.location.search);
const strictPublicSite = document.querySelector('meta[name="ai-newsroom-public-mode"]')?.content === 'strict';
const useSupabase = params.get('source') === 'supabase';
const usePreview = params.get('source') === 'preview';
const useConcise = params.get('source') === 'concise';

const levelOrder = ['elementary', 'middle', 'high', 'adult', 'senior', 'special'];
const levelLabels = {
  elementary: '초등학생',
  middle: '중학생',
  high: '고등학생',
  adult: '성인',
  senior: '시니어',
  special: '특수교육'
};
const categoryLabels = {
  'AI Ethics': 'AI 윤리',
  'AI Agent': 'AI 에이전트',
  Industry: 'AI 산업',
  'Generative AI': '생성형 AI',
  'AI 일반': 'AI 일반'
};
const favoritesKey = 'ai_newsroom_favorites';
const pageSize = 9;

let allNews = [];
let levelExpMap = new Map();
let currentLevel = 'all';
let currentRange = 'all';
let currentCategory = 'all';
let searchQuery = '';
let currentPage = 1;
let favoritesOnly = false;
let favorites = loadFavorites();
let ttsRateSetting = normalizeTtsRate(readSetting('a11y_tts_rate', 'normal'));
let ttsState = { utter: null, playing: false, paused: false, key: null };
const ttsControls = new Set();
let lastDetailTrigger = null;

function readSetting(key, fallback = null) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn('접근성 설정을 브라우저에 저장하지 못했습니다.', error);
  }
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = text;
  return element;
}

function createIcon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');

  const paths = {
    bookmark: ['M6.5 4.5h11v15l-5.5-3.6-5.5 3.6z'],
    external: ['M14 5h5v5', 'm13 11 6-6', 'M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5'],
    example: ['M4 10.5 12 4l8 6.5V20H4z', 'M9 20v-6h6v6'],
    thought: ['M9 18h6', 'M10 21h4', 'M8.2 14.8A6 6 0 1 1 15.8 14.8c-.9.7-1.3 1.3-1.3 2.2h-5c0-.9-.4-1.5-1.3-2.2z'],
    discussion: ['M4 5h12v9H9l-4 3v-3H4z', 'M16 9h4v9h-3v2l-3-2h-3'],
    activity: ['M8 6h12M8 12h12M8 18h12', 'm3.5 6 1 1 2-2', 'm3.5 12 1 1 2-2', 'm3.5 18 1 1 2-2']
  };

  (paths[name] || []).forEach(pathData => {
    const path = document.createElementNS(namespace, 'path');
    path.setAttribute('d', pathData);
    svg.appendChild(path);
  });
  return svg;
}

function loadFavorites() {
  try {
    const stored = JSON.parse(localStorage.getItem(favoritesKey) || '[]');
    return new Set(Array.isArray(stored) ? stored.filter(value => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveFavorites() {
  try {
    localStorage.setItem(favoritesKey, JSON.stringify(Array.from(favorites)));
  } catch (error) {
    console.warn('즐겨찾기를 브라우저에 저장하지 못했습니다.', error);
  }
  updateFavoriteNavigation();
}

function updateFavoriteNavigation() {
  if (favoriteCount) favoriteCount.textContent = String(favorites.size);
  if (favoritesFilter) {
    favoritesFilter.classList.toggle('is-active', favoritesOnly);
    favoritesFilter.setAttribute('aria-pressed', favoritesOnly ? 'true' : 'false');
  }
}

function articleId(article) {
  return String(article.id || article.external_id || article.url || '');
}

function articleTitle(article) {
  const isReviewed = article.summary_status === 'reviewed';
  return (isReviewed && article.title_ko ? article.title_ko : article.title) || article.title_ko || '';
}

function categoryDisplayName(value) {
  return categoryLabels[value] || value;
}

function safeExternalUrl(value) {
  if (!value) return null;
  try {
    const parsed = new URL(value, window.location.href);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

function formatKoreanDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10).replace(/-/g, '.');
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}.${month}.${day}`;
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isKorean(value) {
  return /[\uAC00-\uD7A3]/.test(value || '');
}

function reviewedLevelEntry(n, level) {
  const entry = n && typeof n === 'object' ? levelExpMap.get(n.id) : levelExpMap.get(n);
  const lvlData = entry && entry.levels ? entry.levels[level] : null;
  return lvlData && lvlData.status === 'reviewed' ? lvlData : null;
}

function reviewedLevelCount(n) {
  return levelOrder.filter(level => reviewedLevelEntry(n, level)).length;
}

async function loadLevelExplanations() {
  try {
    const response = await fetch('./data/level_explanations.json');
    if (!response.ok) throw new Error('수준별 설명 데이터를 불러오지 못했습니다.');
    const data = await response.json();
    const items = data.items || {};
    levelExpMap = new Map(Object.entries(items));
  } catch (error) {
    console.warn('level_explanations.json load failed', error);
    levelExpMap = new Map();
  }
}

function normalizeSupabaseArticle(item) {
  return {
    id: item.external_id,
    external_id: item.external_id,
    url: item.url,
    title: item.title_en || item.title_display || '',
    title_ko: item.title_display || item.title_ko || '',
    summary: Array.isArray(item.summary_en) ? item.summary_en : [],
    summary_ko: Array.isArray(item.summary_ko) ? item.summary_ko : [],
    source: item.source,
    date: item.published_at,
    collected_at: item.collected_at || null,
    is_sample: false,
    is_real: true,
    access_type: item.access_type || 'free',
    categories: item.categories || [],
    levels: item.levels || [],
    keywords: item.keywords || [],
    whyImportant: item.whyimportant || '',
    concepts: item.concepts || [],
    summary_status: item.summary_status || 'generated',
    summary_locked: Boolean(item.summary_locked),
    attribution: item.attribution || '',
    reconstruction_notice: item.reconstruction_notice || '',
    rights_basis_url: item.rights_basis_url || ''
  };
}

function showLoadError(message, retry = null) {
  grid.replaceChildren();
  const state = createElement('div', 'empty-state');
  state.appendChild(createElement('strong', '', '뉴스를 불러오지 못했습니다.'));
  state.appendChild(createElement('p', '', message));
  if (typeof retry === 'function') {
    const retryButton = createElement('button', 'filter-reset', '다시 불러오기');
    retryButton.type = 'button';
    retryButton.addEventListener('click', retry);
    state.appendChild(retryButton);
  }
  grid.appendChild(state);
  if (pagination) pagination.hidden = true;
  if (resultCount) resultCount.textContent = '데이터 로드 실패';
}

async function loadData() {
  if (strictPublicSite) {
    try {
      const publicData = await loadVerifiedPublicData({ locationSearch: window.location.search });
      allNews = publicData.news;
      levelExpMap = new Map(Object.entries(publicData.levels.items));
    } catch (error) {
      console.error('공개 데이터 검증 실패', error);
      const message = error instanceof PublicDataLoadError
        ? error.message
        : '공개 데이터를 검증하는 중 알 수 없는 오류가 발생했습니다.';
      showLoadError(message, () => loadData());
      return;
    }
  } else {
    await loadLevelExplanations();

  if (useSupabase) {
    try {
      const config = await import('./supabase-config.js');
      const supabaseUrl = config.SUPABASE_URL;
      const supabaseAnonKey = config.SUPABASE_ANON_KEY;
      if (!supabaseUrl || !supabaseAnonKey) throw new Error('Supabase 설정이 없습니다.');
      const response = await fetch(`${supabaseUrl}/rest/v1/public_news_view?select=*`, {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`
        }
      });
      if (!response.ok) throw new Error('Supabase 공개 뉴스를 불러오지 못했습니다.');
      allNews = (await response.json()).map(normalizeSupabaseArticle);
    } catch (error) {
      console.error('Supabase 로드 실패', error);
      showLoadError(`${error.message} 기본 JSON 모드로 전환하려면 URL의 source 파라미터를 제거하세요.`);
      return;
    }
  } else if (useConcise) {
    try {
      const response = await fetch('./data/news_preview_concise.json');
      if (!response.ok) throw new Error('간결 요약 미리보기를 불러오지 못했습니다.');
      const data = await response.json();
      const items = Array.isArray(data.items) ? data.items : [];
      allNews = items.filter(item => item.summary_status === 'reviewed' && Array.isArray(item.summary_ko) && item.summary_ko.length === 3);
    } catch (error) {
      showLoadError(error.message);
      return;
    }
  } else if (usePreview) {
    try {
      const response = await fetch('./data/news_preview_with_summaries.json');
      if (!response.ok) throw new Error('뉴스 미리보기를 불러오지 못했습니다.');
      const data = await response.json();
      allNews = Array.isArray(data.items) ? data.items : [];
    } catch (error) {
      showLoadError(error.message);
      return;
    }
  } else {
    try {
      const response = await fetch('./data/news.json');
      if (!response.ok) throw new Error('기본 뉴스 데이터를 불러오지 못했습니다.');
      const data = await response.json();
      if (!Array.isArray(data) || data.length === 0) throw new Error('표시할 뉴스가 없습니다.');
      allNews = data;
    } catch (error) {
      console.warn('news.json 로드 실패', error);
      showLoadError(error.message);
      return;
    }
  }
  }

  populateCategories();
  updateFavoriteNavigation();
  render();
}

function populateCategories() {
  if (!categorySelect) return;
  const categories = new Set();
  allNews.forEach(article => (article.categories || []).forEach(category => categories.add(category)));
  categorySelect.replaceChildren();
  const categoryValues = ['all', ...Array.from(categories).sort()];
  categoryValues.forEach(category => {
    const option = createElement('option', '', category === 'all' ? '전체 카테고리' : categoryDisplayName(category));
    option.value = category;
    option.selected = category === currentCategory;
    categorySelect.appendChild(option);
  });
}

function updateFilterSelects() {
  if (categorySelect) categorySelect.value = currentCategory;
  if (dateRangeSelect) dateRangeSelect.value = currentRange;
}

function currentFilterItems() {
  const items = [];
  if (searchQuery) items.push({ label: `검색: ${searchQuery}`, education: false });
  if (currentLevel !== 'all') items.push({ label: `학습 대상: ${levelLabels[currentLevel]}`, education: true });
  if (currentRange !== 'all') {
    const rangeLabels = { today: '오늘', '7d': '최근 7일', '30d': '최근 30일' };
    items.push({ label: `기간: ${rangeLabels[currentRange]}`, education: false });
  }
  if (currentCategory !== 'all') items.push({ label: `카테고리: ${categoryDisplayName(currentCategory)}`, education: false });
  if (favoritesOnly) items.push({ label: '즐겨찾기만 표시 중', education: true });
  return items;
}

function updateFilterSummary(total, totalPages) {
  const filters = currentFilterItems();
  if (resultCount) {
    const pageLabel = totalPages > 1 ? ` · ${currentPage}/${totalPages}페이지` : '';
    resultCount.textContent = `결과 ${total}건${pageLabel}`;
  }
  if (activeFilters) {
    activeFilters.replaceChildren();
    if (!filters.length) {
      activeFilters.appendChild(createElement('span', 'filter-default-label', '현재 적용 필터: 전체 뉴스'));
    } else {
      activeFilters.appendChild(createElement('span', 'filter-default-label', '현재 적용 필터'));
      filters.forEach(filter => {
        activeFilters.appendChild(createElement('span', `filter-chip${filter.education ? ' education-filter' : ''}`, filter.label));
      });
    }
  }
  if (sidebarSelectionSummary) {
    const rangeLabels = { today: '오늘', '7d': '최근 7일', '30d': '최근 30일', all: '전체 기간' };
    const levelLabel = currentLevel === 'all' ? '전체 뉴스' : levelLabels[currentLevel];
    const categoryLabel = currentCategory === 'all' ? '전체 카테고리' : categoryDisplayName(currentCategory);
    sidebarSelectionSummary.textContent = `${levelLabel} · ${rangeLabels[currentRange]} · ${categoryLabel}${favoritesOnly ? ' · 즐겨찾기만' : ''}`;
  }
  if (resetFiltersButton) resetFiltersButton.disabled = filters.length === 0 && currentPage === 1;
}

function resetAllFilters() {
  currentLevel = 'all';
  currentRange = 'all';
  currentCategory = 'all';
  searchQuery = '';
  favoritesOnly = false;
  currentPage = 1;

  if (searchInput) searchInput.value = '';
  updateFilterSelects();
  document.querySelectorAll('.level-btn').forEach(button => {
    const selected = button.dataset.level === 'all';
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
  updateFavoriteNavigation();
  render();
}

function filterNews() {
  const now = new Date();
  let start = null;
  if (currentRange === 'today') start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (currentRange === '7d') start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  if (currentRange === '30d') start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const filtered = allNews.filter(article => {
    if (article.access_type && article.access_type !== 'free') return false;
    if (favoritesOnly && !favorites.has(articleId(article))) return false;
    if (currentCategory !== 'all' && !(article.categories || []).includes(currentCategory)) return false;
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      const searchable = [
        article.title,
        article.title_ko,
        article.source,
        ...(article.categories || []),
        ...(Array.isArray(article.summary_ko) ? article.summary_ko : []),
        ...(Array.isArray(article.keywords) ? article.keywords : [])
      ].filter(Boolean).join(' ').toLowerCase();
      if (!searchable.includes(query)) return false;
    }
    if (start) {
      const published = parseDate(article.date);
      if (!published || published < start) return false;
    }
    return true;
  });

  filtered.sort((left, right) => {
    const leftDate = parseDate(left.date);
    const rightDate = parseDate(right.date);
    if (leftDate && rightDate && rightDate.getTime() !== leftDate.getTime()) return rightDate - leftDate;
    if (leftDate && !rightDate) return -1;
    if (!leftDate && rightDate) return 1;
    const leftKorean = isKorean(left.title);
    const rightKorean = isKorean(right.title);
    if (leftKorean && !rightKorean) return -1;
    if (!leftKorean && rightKorean) return 1;
    return 0;
  });
  return filtered;
}

function appendChips(container, values, className, prefix = '') {
  (values || []).filter(Boolean).forEach(value => {
    container.appendChild(createElement('span', className, `${prefix}${value}`));
  });
}

function createFavoriteButton(article) {
  const id = articleId(article);
  const title = articleTitle(article) || '이 뉴스';
  const button = createElement('button', 'favorite-button');
  button.type = 'button';
  button.appendChild(createIcon('bookmark'));

  const updateState = () => {
    const selected = favorites.has(id);
    button.classList.toggle('is-favorite', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    button.setAttribute('aria-label', `${title} 즐겨찾기 ${selected ? '삭제' : '추가'}`);
    button.title = selected ? '즐겨찾기 삭제' : '즐겨찾기 추가';
  };

  updateState();
  button.addEventListener('click', () => {
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    saveFavorites();
    if (favoritesOnly) render();
    else updateState();
  });
  return button;
}

function createNewsCard(article) {
  const id = articleId(article);
  const title = articleTitle(article);
  const isReviewed = article.summary_status === 'reviewed';
  const hasValidSummary = isReviewed && Array.isArray(article.summary_ko) && article.summary_ko.length > 0;
  const availableLevels = reviewedLevelCount(article);
  const selectedLevelData = currentLevel === 'all' ? null : reviewedLevelEntry(article, currentLevel);

  const card = createElement('article', 'card');
  card.dataset.articleId = id;

  const header = createElement('div', 'card-header');
  const statuses = createElement('div', 'status-group');
  statuses.appendChild(createElement('span', `badge ${article.is_sample ? 'sample' : 'real'}`, article.is_sample ? '예시 뉴스' : '실제 뉴스'));
  header.append(statuses, createFavoriteButton(article));
  card.appendChild(header);

  const categoryList = createElement('div', 'category-list');
  appendChips(categoryList, (article.categories || []).map(categoryDisplayName), 'category-chip');
  if (categoryList.childElementCount) card.appendChild(categoryList);

  const titleElement = createElement('h3', 'card-title', title);
  titleElement.title = title;
  card.appendChild(titleElement);

  const meta = createElement('div', 'card-meta');
  meta.appendChild(createElement('span', 'meta meta-source', article.source || '출처 미상'));
  const formattedDate = formatKoreanDate(article.date);
  if (formattedDate) meta.appendChild(createElement('time', 'meta', formattedDate));
  card.appendChild(meta);

  const summary = createElement('div', 'summary');
  if (hasValidSummary) {
    summary.appendChild(createElement('p', 'summary-preview', article.summary_ko.filter(Boolean).join(' ')));
  } else {
    summary.appendChild(createElement('p', 'summary-pending', '검수된 한국어 요약이 준비 중입니다.'));
  }
  card.appendChild(summary);

  const keywords = createElement('div', 'keyword-list');
  appendChips(keywords, Array.isArray(article.keywords) ? article.keywords.slice(0, 3) : [], 'keyword-chip', '#');
  if (keywords.childElementCount) card.appendChild(keywords);

  let availabilityText = availableLevels > 0 ? `${availableLevels}개 학습 대상 설명 제공` : '학습 대상별 설명 준비 중';
  let availabilityPending = availableLevels === 0;
  if (currentLevel !== 'all') {
    availabilityText = selectedLevelData ? `${levelLabels[currentLevel]} 설명 제공` : `${levelLabels[currentLevel]} 설명 준비 중`;
    availabilityPending = !selectedLevelData;
  }
  const availability = createElement('div', `level-availability${availabilityPending ? ' is-pending' : ''}`, availabilityText);
  card.appendChild(availability);

  const actions = createElement('div', 'card-actions');
  const detailButton = createElement('button', 'detail-button', '뉴스 자세히 보기');
  detailButton.type = 'button';
  detailButton.addEventListener('click', () => openNewsDetail(article, detailButton));
  actions.appendChild(detailButton);

  const originalUrl = safeExternalUrl(article.url);
  if (originalUrl) {
    const original = createElement('a', 'origin-button');
    original.href = originalUrl;
    original.target = '_blank';
    original.rel = 'noopener';
    original.setAttribute('aria-label', `${title} 원문 새 창에서 보기`);
    original.title = '원문 보기';
    original.appendChild(createIcon('external'));
    actions.appendChild(original);
  }
  card.appendChild(actions);
  return card;
}

function renderEmptyState() {
  const state = createElement('div', 'empty-state');
  const title = favoritesOnly ? '저장한 뉴스가 없습니다.' : '조건에 맞는 뉴스가 없습니다.';
  const hint = currentRange !== 'all' ? '기간을 전체로 확장하거나 다른 조건을 선택해 보세요.' : '검색어 또는 필터를 조정해 보세요.';
  state.appendChild(createElement('strong', '', title));
  state.appendChild(createElement('p', '', hint));
  const resetButton = createElement('button', 'filter-reset empty-reset', '전체 필터 초기화');
  resetButton.type = 'button';
  resetButton.addEventListener('click', resetAllFilters);
  state.appendChild(resetButton);
  grid.appendChild(state);
}

function renderPagination(totalPages) {
  if (!pagination) return;
  pagination.replaceChildren();
  if (totalPages <= 1) {
    pagination.hidden = true;
    return;
  }
  pagination.hidden = false;

  const createPageButton = (label, page, options = {}) => {
    const button = createElement('button', 'page-button', label);
    button.type = 'button';
    button.disabled = Boolean(options.disabled);
    if (options.current) button.setAttribute('aria-current', 'page');
    if (options.label) button.setAttribute('aria-label', options.label);
    button.addEventListener('click', () => {
      currentPage = page;
      render();
      document.getElementById('newsSection')?.scrollIntoView({ block: 'start' });
    });
    return button;
  };

  pagination.appendChild(createPageButton('이전', Math.max(1, currentPage - 1), {
    disabled: currentPage === 1,
    label: '이전 뉴스 페이지'
  }));
  for (let page = 1; page <= totalPages; page += 1) {
    pagination.appendChild(createPageButton(String(page), page, {
      current: page === currentPage,
      label: `${page}페이지${page === currentPage ? ', 현재 페이지' : ''}`
    }));
  }
  pagination.appendChild(createPageButton('다음', Math.min(totalPages, currentPage + 1), {
    disabled: currentPage === totalPages,
    label: '다음 뉴스 페이지'
  }));
}

function render() {
  const data = filterNews();
  const total = data.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  currentPage = Math.min(Math.max(currentPage, 1), totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const visible = data.slice(startIndex, startIndex + pageSize);

  grid.replaceChildren();
  if (!visible.length) renderEmptyState();
  else visible.forEach(article => grid.appendChild(createNewsCard(article)));

  renderPagination(total > 0 ? totalPages : 0);
  updateFilterSummary(total, total > 0 ? totalPages : 0);
}

function splitActivitySteps(content) {
  if (typeof content !== 'string') return null;
  const markers = ['먼저,', '다음,'];
  const hasFinalMarker = content.includes('마지막,') || content.includes('마지막으로,');
  if (!markers.every(marker => content.includes(marker)) || !hasFinalMarker) return null;
  const parts = content.split(/(?=먼저,|다음,|마지막으로,|마지막,)/).map(part => part.trim()).filter(Boolean);
  return parts.length >= 3 ? parts : null;
}

function appendDetailSection(parent, title, content, iconName, className = '') {
  if (!content) return;
  const section = createElement('section', `education-block${className ? ` ${className}` : ''}`);
  const heading = createElement('div', 'education-block-title');
  const icon = createElement('span', 'education-block-icon');
  icon.appendChild(createIcon(iconName));
  heading.append(icon, createElement('h4', '', title));
  section.appendChild(heading);
  const activitySteps = iconName === 'activity' ? splitActivitySteps(content) : null;
  if (activitySteps) {
    const list = createElement('ol', 'activity-steps');
    activitySteps.forEach(step => list.appendChild(createElement('li', '', step)));
    section.appendChild(list);
  } else {
    section.appendChild(createElement('p', '', content));
  }
  parent.appendChild(section);
}

function renderDetailEducation(article, level, container) {
  ttsStop(false);
  container.replaceChildren();
  const lvlData = reviewedLevelEntry(article, level);
  if (!lvlData) {
    container.appendChild(createElement('p', 'education-empty', `${levelLabels[level]}을 위한 수준별 설명은 준비 중입니다.`));
    return;
  }

  const heading = createElement('div', 'education-heading');
  const headingText = createElement('div');
  headingText.appendChild(createElement('span', 'education-label', 'EDUCATION CONTENT'));
  headingText.appendChild(createElement('h3', '', `${levelLabels[level]} 맞춤 학습 콘텐츠`));
  heading.append(
    headingText,
    createTtsControls({
      key: `education:${articleId(article)}:${level}`,
      label: `${levelLabels[level]} 맞춤 설명`,
      getText: () => buildEducationSpeechText(lvlData, levelLabels[level])
    })
  );
  container.appendChild(heading);

  const explanation = createElement('section', 'education-block');
  explanation.appendChild(createElement('h4', '', '수준별 뉴스 설명'));
  if (lvlData.summary) explanation.appendChild(createElement('p', '', lvlData.summary));
  if (lvlData.explanation) explanation.appendChild(createElement('p', '', lvlData.explanation));
  if (lvlData.summary || lvlData.explanation) container.appendChild(explanation);

  if (Array.isArray(lvlData.key_words) && lvlData.key_words.length) {
    const concepts = createElement('section', 'education-block');
    concepts.appendChild(createElement('h4', '', '핵심 개념'));
    const conceptGrid = createElement('div', 'concept-grid');
    lvlData.key_words.forEach(item => {
      if (!item || (!item.term && !item.explain)) return;
      const concept = createElement('div', 'concept-card');
      if (item.term) concept.appendChild(createElement('strong', '', item.term));
      if (item.explain) concept.appendChild(createElement('span', '', item.explain));
      conceptGrid.appendChild(concept);
    });
    if (conceptGrid.childElementCount) {
      concepts.appendChild(conceptGrid);
      container.appendChild(concepts);
    }
  }

  appendDetailSection(container, '생활 속 사례', lvlData.example, 'example');
  appendDetailSection(container, '생각해 볼 질문', lvlData.thought_question, 'thought');
  appendDetailSection(container, '토론 질문', lvlData.discussion_question, 'discussion');
  appendDetailSection(container, '수업 활동 아이디어', lvlData.activity_idea, 'activity');
}

function createRightsPanel(n) {
  const originalUrl = safeExternalUrl(n.url);
  const rightsUrl = safeExternalUrl(n.rights_basis_url);
  if (!originalUrl && !rightsUrl && !n.attribution && !n.reconstruction_notice) return null;

  const section = createElement('section', 'detail-section');
  section.appendChild(createElement('h3', '', '원문 및 이용 정보'));
  const panel = createElement('div', 'rights-panel');
  const links = createElement('div', 'rights-links');
  if (originalUrl) {
    const link = createElement('a', 'detail-link', '원문 보기');
    link.href = originalUrl;
    link.target = '_blank';
    link.rel = 'noopener';
    links.appendChild(link);
  }
  if (rightsUrl) {
    const rightsLink = createElement('a', 'detail-link secondary', '저작권·이용 근거');
    rightsLink.href = rightsUrl;
    rightsLink.target = '_blank';
    rightsLink.rel = 'noopener';
    links.appendChild(rightsLink);
  }
  if (links.childElementCount) panel.appendChild(links);
  if (n.attribution) panel.appendChild(createElement('p', '', n.attribution));
  if (n.reconstruction_notice) panel.appendChild(createElement('p', '', n.reconstruction_notice));
  section.appendChild(panel);
  return section;
}

function openNewsDetail(article, trigger) {
  ttsStop(false);
  lastDetailTrigger = trigger || document.activeElement;
  detailContent.replaceChildren();
  const id = articleId(article);
  const title = articleTitle(article);
  const isReviewed = article.summary_status === 'reviewed';

  const topLine = createElement('div', 'detail-topline');
  appendChips(topLine, (article.categories || []).map(categoryDisplayName), 'category-chip');
  topLine.appendChild(createElement('span', `badge ${article.is_sample ? 'sample' : 'real'}`, article.is_sample ? '예시 뉴스' : '실제 뉴스'));
  detailContent.appendChild(topLine);

  const titleElement = createElement('h2', 'detail-title', title);
  titleElement.id = 'detailTitle';
  detailContent.appendChild(titleElement);

  const meta = createElement('div', 'detail-meta');
  meta.appendChild(createElement('strong', '', article.source || '출처 미상'));
  const date = formatKoreanDate(article.date);
  if (date) meta.appendChild(createElement('time', '', date));
  detailContent.appendChild(meta);

  const summarySection = createElement('section', 'detail-section news-summary-panel');
  summarySection.appendChild(createElement('h3', '', '핵심 뉴스 3줄 요약'));
  if (isReviewed && Array.isArray(article.summary_ko) && article.summary_ko.length) {
    const summaryList = createElement('ol', 'detail-summary-list');
    article.summary_ko.forEach(line => summaryList.appendChild(createElement('li', '', line || '')));
    summarySection.appendChild(summaryList);
    summarySection.appendChild(createTtsControls({
      key: `news:${id}`,
      label: '뉴스 제목과 요약',
      getText: () => buildNewsSpeechText(article)
    }));
  } else {
    summarySection.appendChild(createElement('p', 'education-empty', '검수된 한국어 요약이 준비 중입니다.'));
  }
  detailContent.appendChild(summarySection);

  if (Array.isArray(article.keywords) && article.keywords.length) {
    const keywordSection = createElement('section', 'detail-section news-keyword-panel');
    keywordSection.appendChild(createElement('h3', '', '핵심 키워드'));
    const keywords = createElement('div', 'detail-keywords');
    appendChips(keywords, article.keywords, 'keyword-chip', '#');
    keywordSection.appendChild(keywords);
    detailContent.appendChild(keywordSection);
  }

  const educationSection = createElement('section', 'detail-section');
  educationSection.appendChild(createElement('h3', '', '학습 대상별 교육 콘텐츠'));
  const selector = createElement('div', 'detail-level-selector');
  selector.setAttribute('role', 'group');
  selector.setAttribute('aria-label', '상세 화면 학습 대상 선택');
  const educationPanel = createElement('div', 'education-panel');

  const availableLevels = levelOrder.filter(level => reviewedLevelEntry(article, level));
  let selectedLevel = currentLevel !== 'all'
    ? currentLevel
    : (availableLevels[0] || 'elementary');

  const updateDetailLevel = level => {
    ttsStop(false);
    selectedLevel = level;
    selector.querySelectorAll('button').forEach(button => {
      const selected = button.dataset.level === selectedLevel;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    renderDetailEducation(article, selectedLevel, educationPanel);
  };

  levelOrder.forEach(level => {
    const button = createElement('button', 'detail-level-button', levelLabels[level]);
    button.type = 'button';
    button.dataset.level = level;
    button.disabled = !availableLevels.includes(level);
    button.setAttribute('aria-pressed', level === selectedLevel ? 'true' : 'false');
    if (level === selectedLevel) button.classList.add('active');
    if (button.disabled) button.title = `${levelLabels[level]} 설명 준비 중`;
    button.addEventListener('click', () => updateDetailLevel(level));
    selector.appendChild(button);
  });

  educationSection.append(selector, educationPanel);
  detailContent.appendChild(educationSection);
  renderDetailEducation(article, selectedLevel, educationPanel);

  const rightsPanel = createRightsPanel(article);
  if (rightsPanel) detailContent.appendChild(rightsPanel);

  if (typeof detailDialog.showModal === 'function') detailDialog.showModal();
  else detailDialog.setAttribute('open', '');
  document.body.classList.add('dialog-open');
  detailClose.focus();
}

function closeNewsDetail() {
  ttsStop(false);
  if (detailDialog.open && typeof detailDialog.close === 'function') detailDialog.close();
  else {
    detailDialog.removeAttribute('open');
    const trigger = lastDetailTrigger;
    lastDetailTrigger = null;
    trigger?.focus();
  }
  document.body.classList.remove('dialog-open');
}

function getLocalKoreanVoice() {
  if (!('speechSynthesis' in window)) return null;
  return chooseLocalKoreanVoice(window.speechSynthesis.getVoices());
}

function ttsShowStatus(message) {
  const status = document.getElementById('ttsStatus');
  if (!status) return;
  status.textContent = message;
  status.style.display = 'block';
  setTimeout(() => { status.style.display = 'none'; }, 3000);
}

function updateTtsControlStates() {
  ttsControls.forEach(control => {
    const state = deriveTtsControlState(ttsState, control.key);
    control.play.disabled = state.playDisabled;
    control.pause.disabled = state.pauseDisabled;
    control.stop.disabled = state.stopDisabled;
    control.pause.textContent = state.pauseLabel;
    control.pause.setAttribute('aria-label', `${control.label} ${state.pauseLabel}`);
    control.group.dataset.ttsState = state.state;
    control.rate.value = ttsRateSetting;
  });
}

function ttsStop(announce = true) {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  ttsState = { utter: null, playing: false, paused: false, key: null };
  updateTtsControlStates();
  if (announce) ttsShowStatus('음성 읽기를 정지했습니다.');
}

function ttsPauseOrResume() {
  if (!('speechSynthesis' in window) || !ttsState.playing) return;
  if (ttsState.paused) {
    window.speechSynthesis.resume();
    ttsState.paused = false;
    ttsShowStatus('읽기를 이어서 시작합니다.');
  } else {
    window.speechSynthesis.pause();
    ttsState.paused = true;
    ttsShowStatus('읽기를 일시정지했습니다.');
  }
  updateTtsControlStates();
}

function ttsSpeak(text, key) {
  if (!('speechSynthesis' in window)) {
    ttsShowStatus('음성 읽기를 지원하지 않는 브라우저입니다.');
    return false;
  }
  if (!text || !text.trim()) {
    ttsShowStatus('읽을 내용이 없습니다.');
    return false;
  }
  const voice = getLocalKoreanVoice();
  if (!voice) {
    ttsShowStatus('기기에서 사용할 수 있는 로컬 한국어 음성을 찾지 못했습니다. 운영체제의 한국어 음성을 설치해 주세요.');
    return false;
  }
  ttsStop(false);
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'ko-KR';
  utterance.voice = voice;
  utterance.rate = TTS_RATES[ttsRateSetting];
  utterance.onend = () => {
    ttsState = { utter: null, playing: false, paused: false, key: null };
    updateTtsControlStates();
    ttsShowStatus('읽기를 마쳤습니다.');
  };
  utterance.onerror = event => {
    if (event.error === 'canceled' || event.error === 'interrupted') return;
    ttsState = { utter: null, playing: false, paused: false, key: null };
    updateTtsControlStates();
    ttsShowStatus('읽기 중 오류가 발생했습니다.');
  };
  ttsState = { utter: utterance, playing: true, paused: false, key };
  window.speechSynthesis.speak(utterance);
  updateTtsControlStates();
  ttsShowStatus('읽기를 시작합니다.');
  return true;
}

function createTtsControls({ key, label, getText }) {
  const group = createElement('div', 'tts-controls');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', `${label} 음성 읽기`);
  const play = createElement('button', 'tts-button tts-play', '읽어주기');
  play.type = 'button';
  play.setAttribute('aria-label', `${label} 읽어주기`);
  const pause = createElement('button', 'tts-button', '일시정지');
  pause.type = 'button';
  pause.disabled = true;
  const stop = createElement('button', 'tts-button', '정지');
  stop.type = 'button';
  stop.disabled = true;
  const rateLabel = createElement('label', 'tts-rate-label', '속도');
  const rate = createElement('select', 'tts-rate-select');
  rate.setAttribute('aria-label', `${label} 읽기 속도`);
  [['slow', '느리게'], ['normal', '보통'], ['fast', '빠르게']].forEach(([value, text]) => {
    const option = createElement('option', '', text);
    option.value = value;
    option.selected = value === ttsRateSetting;
    rate.appendChild(option);
  });
  rateLabel.appendChild(rate);
  const control = { key, label, group, play, pause, stop, rate };
  ttsControls.add(control);
  play.addEventListener('click', () => ttsSpeak(getText(), key));
  pause.addEventListener('click', ttsPauseOrResume);
  stop.addEventListener('click', () => ttsStop(true));
  rate.addEventListener('change', () => {
    ttsRateSetting = normalizeTtsRate(rate.value);
    writeSetting('a11y_tts_rate', ttsRateSetting);
    updateTtsControlStates();
    if (ttsState.playing) ttsShowStatus('변경한 속도는 다음 읽기부터 적용됩니다.');
  });
  group.append(play, pause, stop, rateLabel);
  updateTtsControlStates();
  return group;
}

function initA11y() {
  const savedFont = normalizeFontSize(readSetting('a11y_font', '100'));
  document.documentElement.setAttribute('data-font-size', savedFont);
  document.querySelectorAll('[data-font]').forEach(button => {
    const selected = button.dataset.font === savedFont;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    button.addEventListener('click', () => {
      const value = button.dataset.font;
      document.documentElement.setAttribute('data-font-size', value);
      writeSetting('a11y_font', value);
      document.querySelectorAll('[data-font]').forEach(item => {
        const active = item.dataset.font === value;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
  });

  const savedContrast = readSetting('a11y_contrast', '0') === '1';
  const contrastToggle = document.getElementById('contrastToggle');
  const applyContrast = enabled => {
    document.documentElement.setAttribute('data-high-contrast', enabled ? 'true' : 'false');
    if (contrastToggle) {
      contrastToggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      contrastToggle.textContent = enabled ? '고대비 해제' : '고대비';
    }
  };
  applyContrast(savedContrast);
  contrastToggle?.addEventListener('click', () => {
    const enabled = document.documentElement.getAttribute('data-high-contrast') !== 'true';
    writeSetting('a11y_contrast', enabled ? '1' : '0');
    applyContrast(enabled);
  });
}

document.querySelectorAll('.level-btn').forEach(button => {
  button.addEventListener('click', () => {
    currentLevel = button.dataset.level;
    currentPage = 1;
    document.querySelectorAll('.level-btn').forEach(item => {
      const selected = item === button;
      item.classList.toggle('active', selected);
      item.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    render();
  });
});

dateRangeSelect?.addEventListener('change', () => {
  currentRange = dateRangeSelect.value;
  currentPage = 1;
  render();
});

categorySelect?.addEventListener('change', () => {
  currentCategory = categorySelect.value;
  currentPage = 1;
  render();
});

searchInput?.addEventListener('input', () => {
  searchQuery = searchInput.value.trim();
  currentPage = 1;
  render();
});

favoritesFilter?.addEventListener('click', () => {
  favoritesOnly = !favoritesOnly;
  currentPage = 1;
  updateFavoriteNavigation();
  render();
  document.getElementById('newsSection')?.scrollIntoView({ block: 'start' });
});

resetFiltersButton?.addEventListener('click', resetAllFilters);

function setFilterSidebarExpanded(expanded) {
  if (!filterSidebar || !filterToggle) return;
  filterSidebar.classList.toggle('is-collapsed', !expanded);
  filterToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  filterPanelContent?.setAttribute('aria-hidden', expanded ? 'false' : 'true');
}

function initFilterSidebar() {
  if (!filterSidebar || !filterToggle) return;
  const sidebarMedia = window.matchMedia?.('(max-width: 1020px)');
  const syncToViewport = event => setFilterSidebarExpanded(!event.matches);
  if (sidebarMedia) {
    syncToViewport(sidebarMedia);
    sidebarMedia.addEventListener?.('change', syncToViewport);
  } else {
    setFilterSidebarExpanded(true);
  }
  filterToggle.addEventListener('click', () => {
    const expanded = filterToggle.getAttribute('aria-expanded') === 'true';
    setFilterSidebarExpanded(!expanded);
  });
}

detailClose?.addEventListener('click', closeNewsDetail);
detailDialog?.addEventListener('cancel', event => {
  event.preventDefault();
  closeNewsDetail();
});
detailDialog?.addEventListener('close', () => {
  ttsStop(false);
  document.body.classList.remove('dialog-open');
  const trigger = lastDetailTrigger;
  lastDetailTrigger = null;
  trigger?.focus();
});
detailDialog?.addEventListener('click', event => {
  if (event.target === detailDialog) closeNewsDetail();
});

initA11y();
initFilterSidebar();
updateFavoriteNavigation();
loadData();

// 기존 음성 읽기 유틸리티의 공개 범위를 유지한다.
window.aiNewsroomTts = { speak: ttsSpeak, pauseOrResume: ttsPauseOrResume, stop: ttsStop };
