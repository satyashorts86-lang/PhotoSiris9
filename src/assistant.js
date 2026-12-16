// PhotoSiris9 — AI assistant: a chat panel where the user types a request and the model edits the image through editor tools
import { AX, paramSpec } from './ui.js';

let A, panel, list, input, sendBtn, imgChk, busy = false, abort = null, stopReq = false;
const messages = []; // canonical history in Anthropic Messages format
const $ = s => document.querySelector(s);
const h = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LS = (k, v) => v === undefined ? (localStorage.getItem('ps9_as_' + k) || '') : localStorage.setItem('ps9_as_' + k, v);
const DEF = { provider: 'anthropic', model: 'claude-sonnet-5-5', oaBase: 'https://router.huggingface.co/v1', oaModel: 'Qwen/Qwen2.5-VL-72B-Instruct', kimiModel: 'kimi-k3.1-pro', gptModel: 'gpt-6.3-astra' };
const GPT_BASE = 'https://api.openai.com/v1';
const KIMI_BASE = 'https://api.moonshot.ai/v1';
const cfg = k => LS(k) || DEF[k] || '';

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';
const EXAMPLES = ['Сделай фото ярче и сочнее', 'Размой фон, оставь человека резким', 'Убери фон', 'Сделай небо более синим', 'Добавь надпись «Привет» сверху', 'Сделай чёрно-белым, кроме человека'];

// ---------------- tools ----------------
const vmode = () => !!(A && A.video && A.video.active);
function videoTools() {
  const V = A.video.agent;
  return [
    { name: 'look', description: 'Посмотреть кадр видео в момент time (секунды) или под курсором.', input_schema: { type: 'object', properties: { time: { type: 'number' } } } },
    { name: 'video_state', description: 'Состояние видеопроекта: формат, длительность, курсор, все клипы с id, дорожкой (v1 основное видео, v2 наложение, tx текст, au музыка), началом и концом на таймлайне, скоростью, громкостью, фильтром.', input_schema: { type: 'object', properties: {} } },
    { name: 'video_edit', description: 'Изменить клип. action: split (разрезать в момент at), delete, move (start, lane), trim (start, duration, source_in — с какой секунды исходника начинать), speed (value 0.25–4), volume (value 0–200 %), filter (preset из списка или filter {' + V.FILTER_KEYS.join(', ') + '}: -100..100, blur 0..40), fade (fade_in, fade_out в секундах), fit (value cover|contain), duplicate, text (text, color, size, y — для текстового клипа), hide_object — скрыть движущийся объект (надпись, логотип, лицо): x, y, w, h — рамка объекта в % кадра под курсором (смотри на кадр через look), mode: erase (стереть, заполнить окружением) | blur | pixel | color; PS9 сам отследит объект во всех кадрах клипа. remove_watermark — убрать неподвижный водяной знак (логотип, надпись канала) во всём клипе: без x,y,w,h PS9 найдёт его сам, с рамкой (в % кадра) — сотрёт точно по буквам внутри рамки. remove_masks — снять все скрытия с клипа. Пресеты фильтров: ' + V.PRESETS.join(', ') + '.',
      input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['split', 'delete', 'move', 'trim', 'speed', 'volume', 'filter', 'fade', 'fit', 'duplicate', 'text', 'hide_object', 'remove_watermark', 'remove_masks'] }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, mode: { type: 'string', enum: ['erase', 'blur', 'pixel', 'color'] }, clip_id: { type: 'string' }, at: { type: 'number' }, start: { type: 'number' }, duration: { type: 'number' }, source_in: { type: 'number' }, lane: { type: 'string', enum: ['v1', 'v2', 'tx', 'au'] }, value: {}, preset: { type: 'string' }, filter: { type: 'object' }, fade_in: { type: 'number' }, fade_out: { type: 'number' }, text: { type: 'string' }, color: { type: 'string' }, size: { type: 'number' } }, required: ['action'] } },
    { name: 'video_add_text', description: 'Добавить текст поверх видео: text, start и dur в секундах, y — высота в % (10 верх, 50 центр, 85 низ), color, size (≈60–140), bg — цвет плашки или пусто.', input_schema: { type: 'object', properties: { text: { type: 'string' }, start: { type: 'number' }, dur: { type: 'number' }, y: { type: 'number' }, color: { type: 'string' }, size: { type: 'number' }, bg: { type: 'string' } }, required: ['text'] } },
    { name: 'video_format', description: 'Формат кадра: 9:16 (Reels/TikTok), 16:9 (YouTube), 1:1, 4:5.', input_schema: { type: 'object', properties: { aspect: { type: 'string', enum: ['9:16', '16:9', '1:1', '4:5'] } }, required: ['aspect'] } },
    { name: 'video_seek', description: 'Поставить курсор таймлайна на time секунд.', input_schema: { type: 'object', properties: { time: { type: 'number' } }, required: ['time'] } },
    { name: 'video_add_photo', description: 'Добавить в конец основной дорожки текущее фото из фоторедактора PS9.', input_schema: { type: 'object', properties: {} } },
    { name: 'video_export', description: 'Экспортировать видео в MP4 и сохранить на устройство. Только если пользователь просит сохранить или экспортировать. upscale=2 или 4 — улучшить качество (увеличить разрешение и резкость), если пользователь просит апскейл / улучшить качество. fps=60 (или 24/25/30/50) — частота кадров; smooth=true — плавность (дорисовать промежуточные кадры).', input_schema: { type: 'object', properties: { upscale: { type: 'integer', enum: [1, 2, 4] }, fps: { type: 'integer', enum: [24, 25, 30, 50, 60] }, smooth: { type: 'boolean' }, enhance: { type: 'boolean' } } } },
  ];
}
function videoSystem() {
  return `Ты — ИИ-помощник видеоредактора внутри PhotoSiris9 (PS9). Пользователь пишет, что сделать с видео, — ты сам выполняешь это инструментами.
- К сообщению приложены кадр под курсором и состояние проекта (клипы с id и временем в секундах).
- Дорожки: v1 — основное видео (клипы идут подряд), v2 — наложение поверх, tx — текст, au — музыка.
- Чтобы убрать кусок из середины: split в начале и в конце куска, затем delete средней части (клипы на v1 сдвинутся сами).
- После правок вызывай look (при необходимости с time), чтобы проверить кадр.
- Чтобы убрать надпись, логотип или лицо: поставь курсор на кадр, где объект хорошо виден (video_seek), посмотри через look, оцени рамку в процентах кадра с небольшим запасом и вызови video_edit action=hide_object. Затем проверь look в начале, середине и конце клипа.
- Не экспортируй без просьбы пользователя.
- Отвечай кратко, на языке пользователя: 1–2 предложения о сделанном.`;
}
function tools() {
  if (vmode()) return videoTools();
  const P = { type: 'number', description: 'в процентах от размера изображения (0–100), отсчёт от левого верхнего угла' };
  const adjKinds = Object.keys(AX.ADJ).filter(k => k !== 'lut'), fxKinds = Object.keys(AX.FX);
  return [
    { name: 'look', description: 'Посмотреть текущее изображение (результат всех слоёв; выделение подсвечено розовым). Вызывай после заметных правок, чтобы проверить результат.', input_schema: { type: 'object', properties: {} } },
    { name: 'get_state', description: 'Получить размеры документа, список слоёв (id, тип, видимость), активный слой и рамку выделения.', input_schema: { type: 'object', properties: {} } },
    { name: 'new_document', description: 'Создать новый пустой документ.', input_schema: { type: 'object', properties: { width: { type: 'integer' }, height: { type: 'integer' }, background: { type: 'string', description: '#rrggbb или transparent' } }, required: ['width', 'height'] } },
    { name: 'select', description: 'Создать или изменить выделение. Коррекции, фильтры, ретушь и заливка применяются только внутри выделения. rect/ellipse — по координатам; subject — ИИ выделяет главный объект (человека, предмет) целиком или внутри рамки x,y,w,h; color — область похожего цвета от точки x,y (например, небо); invert — инвертировать (например, чтобы выделить фон вокруг объекта); none — снять выделение; all — всё.',
      input_schema: { type: 'object', properties: { mode: { type: 'string', enum: ['rect', 'ellipse', 'subject', 'color', 'invert', 'all', 'none'] }, x: P, y: P, w: P, h: P, op: { type: 'string', enum: ['new', 'add', 'subtract', 'intersect'] }, feather: { type: 'number', description: 'растушёвка края, пикс.' }, tolerance: { type: 'number', description: 'допуск для color, 0–255 (по умолч. 32)' } }, required: ['mode'] } },
    { name: 'adjust', description: 'Цветовая/тоновая коррекция. Параметры для каждого kind — в системной инструкции. as_layer=true создаёт корректирующий слой (без разрушения пикселей).',
      input_schema: { type: 'object', properties: { kind: { type: 'string', enum: adjKinds }, params: { type: 'object' }, as_layer: { type: 'boolean' }, layer_id: { type: 'integer' } }, required: ['kind'] } },
    { name: 'filter', description: 'Применить фильтр (размытие, резкость, шум, искажение, стилизация, художественные, освещение и др.). Параметры — в системной инструкции.',
      input_schema: { type: 'object', properties: { kind: { type: 'string', enum: fxKinds }, params: { type: 'object' }, layer_id: { type: 'integer' } }, required: ['kind'] } },
    { name: 'retouch', description: 'ИИ-ретушь на устройстве: skin — сгладить кожу (amount 0–100), restore — восстановить старое фото (amount = шумоподавление), enhance — автоулучшение.',
      input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['skin', 'restore', 'enhance'] }, amount: { type: 'number' }, layer_id: { type: 'integer' } }, required: ['kind'] } },
    { name: 'remove_watermark', description: 'Убрать водяной знак, надпись или логотип с фото: x, y, w, h — рамка в % холста с небольшим запасом (оцени через look). precise=false — заполнить всю рамку (для плотных логотипов).', input_schema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, precise: { type: 'boolean' } }, required: ['x', 'y', 'w', 'h'] } },
    { name: 'remove_object', description: 'Удалить выделенный объект и заполнить место окружением (сначала выдели объект через select).', input_schema: { type: 'object', properties: {} } },
    { name: 'generative_fill', description: 'Нарисовать в выделенной области новое содержимое по описанию (prompt лучше на английском). Без prompt — заполнить окружением. Генерация работает и без ключа (бесплатный генератор), с ключами — лучше.', input_schema: { type: 'object', properties: { prompt: { type: 'string' } } } },
    { name: 'generate_image', description: 'Сгенерировать новую картинку по описанию (prompt на английском, подробно: что, стиль, свет, ракурс). fit=cover — растянуть на весь холст новым слоем (для фона, сцены), fit=contain — вписать новым слоем. Если документа нет — создаётся новый. Работает без ключа (бесплатный генератор), с ключом ChatGPT/Hugging Face — лучше.', input_schema: { type: 'object', properties: { prompt: { type: 'string' }, fit: { type: 'string', enum: ['cover', 'contain'] } }, required: ['prompt'] } },
    { name: 'background', description: 'Работа с фоном за главным объектом: remove — убрать фон (прозрачный), color — заменить цветом, blur — размытый фон, generate — сгенерировать фон по prompt (работает без ключа).',
      input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['remove', 'color', 'blur', 'generate'] }, color: { type: 'string' }, prompt: { type: 'string' } }, required: ['action'] } },
    { name: 'add_text', description: 'Добавить текстовый слой. x,y — центр текста в процентах.',
      input_schema: { type: 'object', properties: { text: { type: 'string' }, x: P, y: P, size: { type: 'number', description: 'кегль в пикселях' }, color: { type: 'string' }, font: { type: 'string', description: 'Любой шрифт Google Fonts по точному названию (для русского текста — с кириллицей: Montserrat, Roboto, Rubik, Oswald, Playfair Display, Lobster, Caveat, Comfortaa, Russo One, Bad Script, Marck Script, Unbounded…), а также Arial, Georgia, Impact' }, bold: { type: 'boolean' }, italic: { type: 'boolean' }, align: { type: 'string', enum: ['left', 'center', 'right'] }, stroke_color: { type: 'string' }, stroke_width: { type: 'number' } }, required: ['text'] } },
    { name: 'edit_text', description: 'Изменить существующий текстовый слой.', input_schema: { type: 'object', properties: { layer_id: { type: 'integer' }, text: { type: 'string' }, size: { type: 'number' }, color: { type: 'string' }, font: { type: 'string' }, bold: { type: 'boolean' }, italic: { type: 'boolean' } }, required: ['layer_id'] } },
    { name: 'layer', description: 'Свойства слоя (по умолчанию активного): непрозрачность 0–100, режим наложения, видимость, имя, сделать активным, стили слоя (style: {dropShadow: {...}|false, stroke: {...}, outerGlow, innerGlow, innerShadow, colorOverlay, gradientOverlay}).',
      input_schema: { type: 'object', properties: { layer_id: { type: 'integer' }, opacity: { type: 'number' }, blend: { type: 'string', enum: Object.keys(AX.BLEND_RU) }, visible: { type: 'boolean' }, name: { type: 'string' }, active: { type: 'boolean' }, style: { type: 'object' } } } },
    { name: 'crop', description: 'Кадрировать изображение по рамке (в процентах).', input_schema: { type: 'object', properties: { x: P, y: P, w: P, h: P }, required: ['x', 'y', 'w', 'h'] } },
    { name: 'resize', description: 'Изменить размер изображения в пикселях (можно указать только ширину или только высоту).', input_schema: { type: 'object', properties: { width: { type: 'integer' }, height: { type: 'integer' } } } },
    { name: 'enhance_quality', description: 'Улучшить качество фото БЕЗ изменения размера: убрать шум, вернуть детали и резкость, выровнять цвет. level 2 — мягко («улучши в 2 раза»), 4 — сильно («улучши в 4 раза»). Это основной инструмент для просьб «улучши фото/качество».', input_schema: { type: 'object', properties: { level: { type: 'integer', enum: [2, 4] }, layer_id: { type: 'integer' } }, required: ['level'] } },
    { name: 'upscale', description: 'Увеличить размер (разрешение) фото в 2–4 раза — только если просят именно увеличить размер/разрешение/пиксели (апскейл на устройстве: шумоподавление, восстановление деталей, резкость, цвет). Для «улучши фото» используй enhance_quality.', input_schema: { type: 'object', properties: { factor: { type: 'number', description: 'во сколько раз, 2 или 4 (от 1.1 до 4)' }, enhance: { type: 'boolean', description: 'дополнительно улучшить цвет и резкость, по умолчанию true' } }, required: ['factor'] } },
    { name: 'fill', description: 'Залить выделение (или весь слой) цветом.', input_schema: { type: 'object', properties: { color: { type: 'string' }, new_layer: { type: 'boolean' }, opacity: { type: 'number' } }, required: ['color'] } },
    { name: 'command', description: 'Выполнить команду редактора: ' + Object.entries(AX.CMDS).map(([k, v]) => `${k} (${v})`).join('; '),
      input_schema: { type: 'object', properties: { name: { type: 'string', enum: Object.keys(AX.CMDS) } }, required: ['name'] } },
  ];
}
function system() {
  if (vmode()) return videoSystem();
  const adjKinds = Object.keys(AX.ADJ).filter(k => k !== 'lut' && k !== 'curves');
  return `Ты — ИИ-помощник внутри графического редактора PhotoSiris9 (PS9). Пользователь пишет, что сделать с изображением, а ты сам выполняешь это инструментами редактора.

Правила:
- Действуй через инструменты, а не объясняй пользователю, как это сделать. Задавай вопрос только если запрос совсем непонятен.
- К сообщению пользователя приложено текущее изображение (выделение подсвечено розовым) и состояние редактора.
- Координаты x, y, w, h — в процентах от ширины и высоты изображения, от левого верхнего угла. Определяй их по картинке.
- Чтобы изменить только часть изображения: сначала select (rect/ellipse по координатам, subject для человека или предмета, color для неба или однотонной области, invert — для фона вокруг объекта), затем коррекция или фильтр. Для мягкого перехода используй feather (10–40 пикс.). Если выделение создавал ты сам ради задачи, в конце сними его: select mode=none.
- Выбирай умеренные значения, чтобы результат выглядел естественно. Если пользователь говорит «сильнее» или «слабее» — меняй соответственно.
- После заметных правок вызови look, проверь результат и при необходимости исправь (command undo отменяет последнее действие).
- Отвечай кратко, на языке пользователя: 1–2 предложения о том, что сделано. Не перечисляй технические параметры, если не просят.
- Если чего-то сделать нельзя (нет документа, нет ключа для генерации), скажи об этом прямо.

Параметры коррекций (adjust.params):
${paramSpec(AX.ADJ, adjKinds)}
curves — Кривые: params {rgb:[[0,0],[x,y],...,[255,255]], r:[...], g:[...], b:[...]} (точки вход→выход 0..255)

Параметры фильтров (filter.params):
${paramSpec(AX.FX, Object.keys(AX.FX))}

Стили слоя (layer.style):
${AX.STYLE_DEFS.map(([k, n, ps]) => `${k} — ${n}: ${ps.map(p => p[0] + (Array.isArray(p[2]) ? ' (' + p[2].join('|') + ')' : p[2] === 'color' ? ' (#rrggbb)' : ` (${p[2]}..${p[3]})`)).join(', ')}`).join('\n')}

Режимы наложения: ${Object.entries(AX.BLEND_RU).map(([k, v]) => `${k} (${v})`).join(', ')}`;
}

// ---------------- execution ----------------
async function exec(name, a) {
  a = a || {};
  if (vmode()) {
    const V = A.video.agent;
    switch (name) {
      case 'look': return { text: 'Кадр видео:', image: await V.frameJpeg(a.time) };
      case 'video_state': return { text: JSON.stringify(V.state()) };
      case 'video_edit': return { text: await V.edit(a) };
      case 'video_add_text': return { text: await V.addText(a) };
      case 'video_format': return { text: await V.format(a) };
      case 'video_seek': return { text: await V.seek(a) };
      case 'video_add_photo': return { text: await V.addPhoto() };
      case 'video_export': return { text: await V.export(a) };
    }
    throw new Error('В видеорежиме этот инструмент недоступен: ' + name);
  }
  switch (name) {
    case 'look': { const j = AX.snapshotJpeg(); if (!j) return { text: 'Нет открытого документа' }; return { text: 'Текущее изображение:', image: j }; }
    case 'get_state': return { text: JSON.stringify(AX.state()) };
    case 'new_document': return { text: await AX.newDocument(a) };
    case 'select': return { text: await AX.select(a) };
    case 'adjust': return { text: await AX.adjust(a) };
    case 'filter': return { text: await AX.filter(a) };
    case 'retouch': return { text: await AX.retouch(a) };
    case 'remove_watermark': return { text: await AX.removeWatermark(a) };
    case 'remove_object': return { text: await AX.removeObject(a) };
    case 'generative_fill': return { text: await AX.generativeFill(a) };
    case 'generate_image': return { text: await AX.generateImage(a) };
    case 'background': return { text: await AX.background(a) };
    case 'add_text': return { text: await AX.addText(a) };
    case 'edit_text': return { text: await AX.editText(a) };
    case 'layer': return { text: await AX.layer(a) };
    case 'crop': return { text: await AX.crop(a) };
    case 'resize': return { text: await AX.resize(a) };
    case 'enhance_quality': return { text: await AX.enhanceQuality(a) };
    case 'upscale': return { text: await AX.upscale(a) };
    case 'fill': return { text: await AX.fill(a) };
    case 'command': return { text: await AX.command(a) };
  }
  throw new Error('Неизвестный инструмент ' + name);
}
const STEP_RU = { generate_image: 'Рисую картинку', video_state: 'Смотрю таймлайн', upscale: 'Увеличиваю фото', enhance_quality: 'Улучшаю качество', video_edit: 'Монтаж', video_add_text: 'Текст на видео', video_format: 'Формат кадра', video_seek: 'Перемотка', video_add_photo: 'Фото в видео', video_export: 'Экспорт видео', look: 'Смотрю на результат', get_state: 'Проверяю слои', new_document: 'Новый документ', select: 'Выделение', adjust: 'Коррекция', filter: 'Фильтр', retouch: 'Ретушь', remove_watermark: 'Убираю водяной знак', remove_object: 'Удаление объекта', generative_fill: 'Генеративная заливка', background: 'Фон', add_text: 'Текст', edit_text: 'Правка текста', layer: 'Слой', crop: 'Кадрирование', resize: 'Размер', fill: 'Заливка', command: 'Команда' };
function stepLabel(name, a) {
  a = a || {}; let x = STEP_RU[name] || name;
  if (name === 'adjust' && AX.ADJ[a.kind]) x += ': ' + AX.ADJ[a.kind].ru; else if (name === 'filter' && AX.FX[a.kind]) x += ': ' + AX.FX[a.kind].ru;
  else if (name === 'select') x += ': ' + ({ rect: 'прямоугольник', ellipse: 'овал', subject: 'объект (ИИ)', color: 'по цвету', invert: 'инверсия', all: 'всё', none: 'снять' }[a.mode] || a.mode);
  else if (name === 'command' && AX.CMDS[a.name]) x += ': ' + AX.CMDS[a.name]; else if (name === 'add_text') x += ': «' + String(a.text || '').slice(0, 30) + '»';
  else if (name === 'video_edit') x += ': ' + ({ split: 'разрезать', delete: 'удалить', move: 'переместить', trim: 'обрезать', speed: 'скорость', volume: 'громкость', filter: 'фильтр', fade: 'затухание', fit: 'заполнение', duplicate: 'копия', text: 'текст', hide_object: 'скрыть объект', remove_masks: 'снять скрытия' }[a.action] || a.action);
  else if (name === 'video_add_text') x += ': «' + String(a.text || '').slice(0, 30) + '»';
  else if (name === 'background') x += ': ' + ({ remove: 'убрать', color: 'цвет', blur: 'размытие', generate: 'генерация' }[a.action] || a.action);
  return x;
}

// ---------------- model providers ----------------
async function callModel() {
  trimHistory();
  abort = new AbortController();
  if (cfg('provider') === 'openai') return callOpenAI(cfg('oaBase'), cfg('oaKey') || localStorage.getItem('ps9_hf_token') || '', cfg('oaModel'));
  if (cfg('provider') === 'kimi') return callOpenAI(KIMI_BASE, cfg('kimiKey'), cfg('kimiModel'), true);
  if (cfg('provider') === 'chatgpt') return callResponses();
  resp = null;
  const key = cfg('key'); if (!key) throw new Error('NO_KEY');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: abort.signal,
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: cfg('model'), max_tokens: 2048, system: system(), tools: tools(), messages: messages.map(m => m.role === 'assistant' ? { ...m, content: m.content.filter(b => b.type !== 'reasoning').length ? m.content.filter(b => b.type !== 'reasoning') : [{ type: 'text', text: '…' }] } : m) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(apiErr(r.status, j.error && j.error.message));
  return { content: j.content || [], stop: j.stop_reason };
}
// POST JSON. On Android and in the Windows app the request goes through native code, so services without browser CORS (Kimi) work too.
async function postJSON(url, headers, body) {
  const C = window.Capacitor;
  if (C && C.isNativePlatform && C.isNativePlatform()) {
    const { CapacitorHttp } = await import('@capacitor/core');
    const r = await CapacitorHttp.post({ url, headers: { 'content-type': 'application/json', ...headers }, data: body, connectTimeout: 30000, readTimeout: 180000 });
    let j = r.data; if (typeof j === 'string') { try { j = JSON.parse(j); } catch { j = { message: j }; } }
    return { ok: r.status >= 200 && r.status < 300, status: r.status, j: j || {} };
  }
  if (window.ps9desktop && window.ps9desktop.httpPost) {
    const r = await window.ps9desktop.httpPost(url, { 'content-type': 'application/json', ...headers }, JSON.stringify(body));
    let j = {}; try { j = JSON.parse(r.text); } catch { j = { message: r.text }; }
    return { ok: r.status >= 200 && r.status < 300, status: r.status, j };
  }
  const r = await fetch(url, { method: 'POST', signal: abort.signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { ok: r.ok, status: r.status, j: await r.json().catch(() => ({})) };
}
async function callOpenAI(base, key, model, native = false, newTokens = false) {
  if (!key) throw new Error('NO_KEY');
  const msgs = [{ role: 'system', content: system() }];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.content.filter(b => b.type === 'text').map(b => b.text).join('\n'), calls = m.content.filter(b => b.type === 'tool_use'), rs = m.content.find(b => b.type === 'reasoning');
      msgs.push({ role: 'assistant', content: text || (calls.length ? '' : null), ...(rs ? { reasoning_content: rs.text } : {}), ...(calls.length ? { tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input || {}) } })) } : {}) });
    } else {
      const parts = [], imgs = [];
      for (const b of m.content) {
        if (b.type === 'tool_result') { const t = b.content.filter(x => x.type === 'text').map(x => x.text).join('\n'); msgs.push({ role: 'tool', tool_call_id: b.tool_use_id, content: t || 'ok' }); for (const x of b.content) if (x.type === 'image') imgs.push(x); }
        else if (b.type === 'text') parts.push({ type: 'text', text: b.text });
        else if (b.type === 'image') parts.push({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + b.source.data } });
      }
      for (const x of imgs) parts.push({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + x.source.data } });
      if (parts.length) msgs.push({ role: 'user', content: parts });
    }
  }
  const body = { model, ...(newTokens ? { max_completion_tokens: 4096 } : { max_tokens: 4096 }), messages: msgs, tools: tools().map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) };
  const url = base.replace(/\/+$/, '') + '/chat/completions', hdr = { authorization: 'Bearer ' + key };
  const r = native ? await postJSON(url, hdr, body) : await (async () => { const x = await fetch(url, { method: 'POST', signal: abort.signal, headers: { 'content-type': 'application/json', ...hdr }, body: JSON.stringify(body) }); return { ok: x.ok, status: x.status, j: await x.json().catch(() => ({})) }; })();
  const j = r.j;
  if (!r.ok) throw new Error(apiErr(r.status, (j.error && (j.error.message || j.error)) || j.message));
  const msg = (j.choices && j.choices[0] && j.choices[0].message) || {}, content = [];
  if (msg.reasoning_content) content.push({ type: 'reasoning', text: msg.reasoning_content });
  if (msg.content) content.push({ type: 'text', text: msg.content });
  for (const c of msg.tool_calls || []) { let input = {}; try { input = JSON.parse(c.function.arguments || '{}'); } catch { } content.push({ type: 'tool_use', id: c.id || ('t' + Math.random().toString(36).slice(2)), name: c.function.name, input }); }
  return { content };
}
// ChatGPT: current GPT models call tools only through the Responses API. The conversation continues server-side
// through previous_response_id, so each request sends only what is new since the last answer.
let resp = null; // { id, upto, model }
async function callResponses() {
  const key = cfg('gptKey'), model = cfg('gptModel'); if (!key) throw new Error('NO_KEY');
  if (resp && resp.model !== model) resp = null;
  let from = resp ? resp.upto : messages.length - 1;
  if (!resp) for (let i = messages.length - 1; i >= 0; i--) { const m = messages[i]; if (m.role === 'user' && m.content.some(b => b.type === 'text') && !m.content.some(b => b.type === 'tool_result')) { from = i; break; } }
  const input = [];
  for (const m of messages.slice(from)) {
    if (m.role !== 'user') continue;
    const parts = [], imgs = [];
    for (const b of m.content) {
      if (b.type === 'tool_result') { input.push({ type: 'function_call_output', call_id: b.tool_use_id, output: b.content.filter(x => x.type === 'text').map(x => x.text).join('\n') || 'ok' }); for (const x of b.content) if (x.type === 'image') imgs.push(x); }
      else if (b.type === 'text') parts.push({ type: 'input_text', text: b.text });
      else if (b.type === 'image') parts.push({ type: 'input_image', image_url: 'data:image/jpeg;base64,' + b.source.data });
    }
    for (const x of imgs) parts.push({ type: 'input_image', image_url: 'data:image/jpeg;base64,' + x.source.data });
    if (parts.length) input.push({ role: 'user', content: parts });
  }
  const body = { model, instructions: system(), input, max_output_tokens: 4096, reasoning: { effort: 'low' },
    tools: tools().map(t => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema, strict: false })), ...(resp ? { previous_response_id: resp.id } : {}) };
  const r = await postJSON(GPT_BASE + '/responses', { authorization: 'Bearer ' + key }, body), j = r.j;
  if (!r.ok) { if (resp && /previous_response/i.test(JSON.stringify(j))) resp = null; throw new Error(apiErr(r.status, (j.error && (j.error.message || j.error)) || j.message)); }
  const content = [];
  for (const o of j.output || []) {
    if (o.type === 'message') for (const c of o.content || []) { if (c.type === 'output_text' && c.text) content.push({ type: 'text', text: c.text }); }
    else if (o.type === 'function_call') { let a = {}; try { a = JSON.parse(o.arguments || '{}'); } catch { } content.push({ type: 'tool_use', id: o.call_id, name: o.name, input: a }); }
  }
  resp = { id: j.id, upto: messages.length + 1, model }; // the answer is stored at messages[messages.length]
  return { content };
}
function apiErr(status, m) {
  if (status === 401 || status === 403) return 'Ключ API не подошёл. Проверьте его в настройках помощника (⚙).';
  if (status === 429) return 'Слишком много запросов или закончился лимит. Попробуйте позже.';
  if (status === 404) return 'Модель не найдена: проверьте название модели в настройках (⚙). ' + (m || '');
  return 'Ошибка API ' + status + (m ? ': ' + m : '');
}
// keep requests small: only the newest two images, only the last few turns
function trimHistory() {
  let imgs = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]; if (m.role !== 'user') continue;
    for (const b of m.content) {
      const list2 = b.type === 'tool_result' ? b.content : [b];
      for (let k = 0; k < list2.length; k++) if (list2[k].type === 'image') { imgs++; if (imgs > 2) list2[k] = { type: 'text', text: '[старое изображение удалено]' }; }
    }
  }
  const starts = messages.map((m, i) => m.role === 'user' && m.content.some(b => b.type === 'text') && !m.content.some(b => b.type === 'tool_result') ? i : -1).filter(i => i >= 0);
  if (starts.length > 6) { const n = starts[starts.length - 6]; messages.splice(0, n); if (resp) resp.upto -= n; }
}

// ---------------- conversation ----------------
async function send(text) {
  text = text.trim(); if (!text || busy) return;
  if ((cfg('provider') === 'anthropic' && !cfg('key')) || (cfg('provider') === 'kimi' && !cfg('kimiKey')) || (cfg('provider') === 'chatgpt' && !cfg('gptKey'))) { settings(true); return; }
  busy = true; stopReq = false; setBusy(true); input.value = ''; autoGrow();
  addMsg('user', esc(text));
  const turn = addMsg('bot', '<div class="steps"></div><div class="txt"><span class="dots"><i></i><i></i><i></i></span></div>');
  const steps = turn.querySelector('.steps'), txt = turn.querySelector('.txt');
  const startPos = AX.historyPos(), startDoc = A.doc, inVideo = vmode(); let said = '', changed = false;
  const content = [];
  if (vmode()) {
    if (imgChk.checked && A.video.agent.state().clips.length) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await A.video.agent.frameJpeg() } });
    content.push({ type: 'text', text: text + '\n\n[Видеопроект]\n' + JSON.stringify(A.video.agent.state()) });
  } else {
    if (imgChk.checked && A.doc) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: AX.snapshotJpeg() } });
    content.push({ type: 'text', text: text + '\n\n[Состояние редактора]\n' + JSON.stringify(AX.state()) });
  }
  messages.push({ role: 'user', content });
  try {
    for (let round = 0; round < 16 && !stopReq; round++) {
      const res = await callModel();
      messages.push({ role: 'assistant', content: res.content.length ? res.content : [{ type: 'text', text: '…' }] });
      for (const b of res.content) if (b.type === 'text' && b.text.trim()) said += (said ? '\n\n' : '') + b.text.trim();
      txt.innerHTML = said ? fmt(said) : '<span class="dots"><i></i><i></i><i></i></span>';
      const calls = res.content.filter(b => b.type === 'tool_use'); if (!calls.length) break;
      const results = [];
      for (const c of calls) {
        const st = h(`<div class="step run"><span class="ic"></span><span>${esc(stepLabel(c.name, c.input))}</span></div>`); steps.appendChild(st); scroll();
        if (stopReq) { results.push({ type: 'tool_result', tool_use_id: c.id, content: [{ type: 'text', text: 'Остановлено пользователем' }], is_error: true }); st.className = 'step err'; continue; }
        try {
          const r = await exec(c.name, c.input); const cont = [{ type: 'text', text: r.text }];
          if (r.image) cont.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: r.image } });
          results.push({ type: 'tool_result', tool_use_id: c.id, content: cont }); st.className = 'step ok';
          if (!['look', 'get_state'].includes(c.name)) changed = true;
        } catch (e) {
          console.warn(e); results.push({ type: 'tool_result', tool_use_id: c.id, content: [{ type: 'text', text: 'Ошибка: ' + e.message }], is_error: true });
          st.className = 'step err'; st.title = e.message;
        }
      }
      messages.push({ role: 'user', content: results });
    }
    if (stopReq) said += (said ? '\n\n' : '') + 'Остановлено.';
    txt.innerHTML = said ? fmt(said) : (changed ? 'Готово.' : '');
  } catch (e) {
    console.error(e);
    // drop the unfinished exchange so the next request starts clean
    while (messages.length && !(messages[messages.length - 1].role === 'user' && messages[messages.length - 1].content.some(b => b.type === 'text') && !messages[messages.length - 1].content.some(b => b.type === 'tool_result'))) messages.pop();
    messages.pop(); resp = null;
    if (e.name === 'AbortError') txt.innerHTML = fmt(said ? said + '\n\nОстановлено.' : 'Остановлено.');
    else if (e.message === 'NO_KEY') { txt.innerHTML = 'Нужен ключ API. Откройте настройки помощника (⚙).'; settings(true); }
    else txt.innerHTML = `<span class="err">${esc(e.message === 'Failed to fetch' ? 'Нет связи с сервером ИИ. Проверьте интернет.' : e.message)}</span>`;
  } finally {
    busy = false; abort = null; setBusy(false); if (A.doc && innerWidth <= 900) A.fit();
    if (changed && !inVideo && A.doc === startDoc && AX.historyPos() > startPos) {
      const u = h('<button class="btn sm undoall">↶ Отменить правки помощника</button>');
      u.onclick = () => { if (A.doc !== startDoc) return A.toast('Откройте тот же документ'); const n = AX.undoTo(startPos); u.disabled = true; u.textContent = n ? 'Отменено' : 'Нечего отменять'; };
      turn.appendChild(u);
    }
    scroll();
  }
}
function fmt(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>'); }
function addMsg(who, html) { const e = h(`<div class="am ${who}">${html}</div>`); list.querySelector('.hint')?.remove(); list.appendChild(e); scroll(); return e; }
function scroll() { list.scrollTop = list.scrollHeight; }
function setBusy(b) { sendBtn.innerHTML = b ? '■' : '➤'; sendBtn.title = b ? 'Остановить' : 'Отправить'; panel.classList.toggle('busy', b); }
function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight) + 'px'; }
function hint() {
  list.innerHTML = ''; const e = h(`<div class="hint"><p>Напишите, что сделать с изображением, — помощник выполнит это сам. Каждый шаг попадает в историю, его можно отменить.</p><div class="chips"></div></div>`);
  for (const x of EXAMPLES) { const c = h(`<button class="chip">${esc(x)}</button>`); c.onclick = () => { input.value = x; autoGrow(); input.focus(); }; e.querySelector('.chips').appendChild(c); }
  list.appendChild(e);
}

// ---------------- settings ----------------
function settings(reason) {
  const m = $('#modal'); m.innerHTML = '';
  const d = h(`<div class="dlg"><div class="dh">Настройки помощника ИИ</div><div class="db">
    ${reason ? '<p style="color:var(--accent2)">Чтобы помощник работал, нужен ключ API модели ИИ.</p>' : ''}
    <div class="drow"><label>Модель ИИ</label><select class="pv"><option value="anthropic">Claude (Anthropic) — рекомендуется</option><option value="chatgpt">ChatGPT (OpenAI)</option><option value="kimi">Kimi (Moonshot AI)</option><option value="openai">OpenAI-совместимый сервис (Hugging Face и др.)</option></select></div>
    <div class="g-a">
      <p class="muted">Ключ: platform.claude.com → Settings → API keys → Create key. Оплата по использованию; одна правка обычно стоит меньше цента.</p>
      <div class="drow"><label>Ключ (sk-ant-…)</label><input type="password" class="k" placeholder="sk-ant-..."></div>
      <div class="drow"><label>Модель</label><input type="text" class="m"></div>
    </div>
    <div class="g-g">
      <p class="muted">Ключ: platform.openai.com → API keys → Create new secret key. Нужен пополненный баланс (оплачивается отдельно от подписки ChatGPT Plus).</p>
      <div class="drow"><label>Ключ OpenAI (sk-…)</label><input type="password" class="gk" placeholder="sk-..."></div>
      <div class="drow"><label>Модель</label><input type="text" class="gm"></div>
    </div>
    <div class="g-k">
      <p class="muted">Ключ: platform.kimi.ai → Console → API Keys → Create. Нужен пополненный баланс. Kimi видит фото и умеет вызывать инструменты PS9.</p>
      <div class="drow"><label>Ключ Kimi (sk-…)</label><input type="password" class="kk" placeholder="sk-..."></div>
      <div class="drow"><label>Модель</label><input type="text" class="km"></div>
    </div>
    <div class="g-o">
      <p class="muted">Подойдёт любой сервис с OpenAI Chat Completions и вызовом функций (tools). По умолчанию — Hugging Face с вашим ключом hf_ из «Настроек ИИ». Работает хуже, чем Claude, модель должна поддерживать изображения и tools.</p>
      <div class="drow"><label>Адрес API</label><input type="text" class="ob"></div>
      <div class="drow"><label>Ключ</label><input type="password" class="ok2" placeholder="пусто — ключ Hugging Face"></div>
      <div class="drow"><label>Модель</label><input type="text" class="om"></div>
    </div>
    <div class="drow"><label>Генератор картинок</label><select class="ig"><option value="auto">Авто (что доступно, иначе бесплатный)</option><option value="free">Бесплатный (без ключа)</option><option value="openai">ChatGPT (OpenAI, платно)</option><option value="hf">Hugging Face</option></select></div>
    <p class="muted">Чем помощник рисует новые картинки и фоны. «Бесплатный» работает без ключа, но медленнее. Для ChatGPT нужен ключ OpenAI (выберите ChatGPT выше и вставьте ключ).</p>
    <p class="muted">Ключи хранятся только на этом устройстве и отправляются только выбранному сервису ИИ.</p>
  </div><div class="df"><button class="btn cancel">Отмена</button><button class="btn pri ok">Сохранить</button></div></div>`);
  const q = s => d.querySelector(s), pv = q('.pv');
  pv.value = cfg('provider'); q('.k').value = LS('key'); q('.m').value = cfg('model'); q('.ob').value = cfg('oaBase'); q('.ok2').value = LS('oaKey'); q('.om').value = cfg('oaModel'); q('.kk').value = LS('kimiKey'); q('.km').value = cfg('kimiModel'); q('.gk').value = LS('gptKey'); q('.gm').value = cfg('gptModel');
  const sw = () => { q('.g-a').style.display = pv.value === 'anthropic' ? '' : 'none'; q('.g-o').style.display = pv.value === 'openai' ? '' : 'none'; q('.g-k').style.display = pv.value === 'kimi' ? '' : 'none'; q('.g-g').style.display = pv.value === 'chatgpt' ? '' : 'none'; }; pv.onchange = sw; sw();
  const close = () => { m.classList.remove('on'); m.innerHTML = ''; };
  q('.cancel').onclick = close;
  q('.ig').value = localStorage.getItem('ps9_img_src') || 'auto';
  q('.ok').onclick = () => { localStorage.setItem('ps9_img_src', q('.ig').value); LS('provider', pv.value); LS('key', q('.k').value.trim()); LS('model', q('.m').value.trim() || DEF.model); LS('oaBase', q('.ob').value.trim() || DEF.oaBase); LS('oaKey', q('.ok2').value.trim()); LS('oaModel', q('.om').value.trim() || DEF.oaModel); LS('kimiKey', q('.kk').value.trim()); LS('kimiModel', q('.km').value.trim() || DEF.kimiModel); LS('gptKey', q('.gk').value.trim()); LS('gptModel', q('.gm').value.trim() || DEF.gptModel); close(); A.toast('Настройки помощника сохранены'); };
  m.appendChild(d); m.classList.add('on');
}

// ---------------- panel ----------------
export function openAssistant(show = true) {
  panel.classList.toggle('on', show); $('#btnAssist').classList.toggle('on', show); document.body.classList.toggle('asopen', show);
  if (show && innerWidth <= 900) $('#dock').classList.remove('open');
  setTimeout(() => { if (A.doc) A.fit(); }, 80); // canvas area shrinks or grows with the panel
  if (show && innerWidth > 900) setTimeout(() => input.focus(), 60);
}
export function initAssistant(app) {
  A = app; A.openAssistant = () => openAssistant(true);
  const b = h(`<button class="ibtn" id="btnAssist" title="Помощник ИИ">${ICON}</button>`); $('#topright').prepend(b);
  b.onclick = () => openAssistant(!panel.classList.contains('on'));
  panel = h(`<section id="assist"><div class="ah"><span class="t">${ICON} Помощник ИИ</span><button class="ibtn ag" title="Настройки">⚙</button><button class="ibtn an" title="Новый разговор">⟲</button><button class="ibtn ax" title="Закрыть">✕</button></div>
    <div class="al"></div>
    <div class="af"><label class="ai muted"><input type="checkbox" class="aimg" checked> Показывать ИИ изображение</label>
    <div class="arow"><textarea rows="1" placeholder="Что сделать с фото? Например: размой фон"></textarea><button class="asend" title="Отправить">➤</button></div></div></section>`);
  document.body.appendChild(panel);
  list = panel.querySelector('.al'); input = panel.querySelector('textarea'); sendBtn = panel.querySelector('.asend'); imgChk = panel.querySelector('.aimg');
  imgChk.checked = LS('img') !== '0'; imgChk.onchange = () => LS('img', imgChk.checked ? '1' : '0');
  panel.querySelector('.ax').onclick = () => openAssistant(false);
  panel.querySelector('.ag').onclick = () => settings(false);
  panel.querySelector('.an').onclick = () => { if (busy) return; messages.length = 0; resp = null; hint(); };
  sendBtn.onclick = () => { if (busy) { stopReq = true; if (abort) abort.abort(); } else send(input.value); };
  input.oninput = autoGrow;
  input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!busy) send(input.value); } e.stopPropagation(); };
  panel.addEventListener('pointerdown', e => e.stopPropagation());
  hint();
}
export const _test = { messages, exec, tools, system, send };
