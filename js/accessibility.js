export const TTS_RATES = Object.freeze({ slow: 0.8, normal: 1, fast: 1.2 });

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function chooseLocalKoreanVoice(voices = []) {
  if (!Array.isArray(voices)) return null;
  return voices.find(voice => {
    const language = cleanText(voice?.lang).toLowerCase();
    return language.startsWith('ko') && voice?.localService === true;
  }) || null;
}

export function buildNewsSpeechText(article = {}) {
  const parts = [cleanText(article.title_ko || article.title)];
  if (Array.isArray(article.summary_ko)) {
    parts.push(...article.summary_ko.map(cleanText).filter(Boolean));
  }
  return parts.filter(Boolean).join(' ');
}

export function buildEducationSpeechText(levelData = {}, levelLabel = '') {
  const parts = [];
  const label = cleanText(levelLabel);
  if (label) parts.push(`${label} 맞춤 학습 콘텐츠입니다.`);
  [['맞춤 설명', levelData.summary], ['핵심 설명', levelData.explanation]].forEach(([title, value]) => {
    const text = cleanText(value);
    if (text) parts.push(`${title}. ${text}`);
  });
  if (Array.isArray(levelData.key_words) && levelData.key_words.length) {
    const concepts = levelData.key_words.map(item => {
      if (!item || typeof item !== 'object') return '';
      const term = cleanText(item.term);
      const explanation = cleanText(item.explain);
      return [term, explanation].filter(Boolean).join('. ');
    }).filter(Boolean);
    if (concepts.length) parts.push(`핵심 개념. ${concepts.join('. ')}`);
  }
  [
    ['생활 속 사례', levelData.example],
    ['생각해 볼 질문', levelData.thought_question],
    ['토론 질문', levelData.discussion_question],
    ['수업 활동', levelData.activity_idea],
  ].forEach(([title, value]) => {
    const text = cleanText(value);
    if (text) parts.push(`${title}. ${text}`);
  });
  return parts.join(' ');
}

export function normalizeFontSize(value) {
  return ['100', '125', '150'].includes(String(value)) ? String(value) : '100';
}

export function normalizeTtsRate(value) {
  return Object.hasOwn(TTS_RATES, value) ? value : 'normal';
}

export function deriveTtsControlState(ttsState = {}, controlKey = '') {
  const current = ttsState.key === controlKey;
  const playing = current && ttsState.playing === true;
  const paused = playing && ttsState.paused === true;
  return {
    current,
    playDisabled: playing && !paused,
    pauseDisabled: !playing,
    stopDisabled: !current || (!playing && ttsState.paused !== true),
    pauseLabel: paused ? '이어 읽기' : '일시정지',
    state: paused ? 'paused' : (playing ? 'playing' : 'idle')
  };
}
