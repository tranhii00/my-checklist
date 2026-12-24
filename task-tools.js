/**
 * Phần tính toán dùng chung cho web điện thoại và tool laptop: việc lặp lại, gói dữ liệu gọn, đồng hồ nghỉ, bài thay thế.
 * Không đụng giao diện, không ghi dữ liệu. File này phải giống hệt nhau ở hai nơi:
 *   my-checklist-web/task-tools.js  và  AUTO_POST_FB - Copy/frontend/src/vendor/task-tools.js
 */
(function (root) {
  'use strict';

  const REPEAT_LABELS = { daily: 'Hằng ngày', weekly: 'Hằng tuần', monthly: 'Hằng tháng' };
  const SLIM_AFTER_DAYS = 45;

  const pad2 = (n) => String(n).padStart(2, '0');
  const toStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  function toDate(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  }
  function addDays(dateStr, days) {
    const d = toDate(dateStr);
    d.setDate(d.getDate() + days);
    return toStr(d);
  }
  const taskDate = (t) => String((t && (t.date || t.dateKey || t.dueDate)) || '').slice(0, 10);

  function repeatOf(task) {
    const value = task && (task.repeat || task.recurring);
    return REPEAT_LABELS[value] ? value : '';
  }

  // Mốc cố định của chuỗi: thứ trong tuần (weekly) hoặc ngày trong tháng (monthly)
  function repeatAnchor(dateStr, repeat) {
    const d = toDate(dateStr);
    if (!d) return null;
    if (repeat === 'weekly') return d.getDay();
    if (repeat === 'monthly') return d.getDate();
    return null;
  }

  /** Lần kế tiếp: sau `dateStr` và không sớm hơn `notBefore`. Ngày 31 rơi vào tháng ngắn thì lấy ngày cuối tháng. */
  function nextRepeatDate(dateStr, repeat, anchor, notBefore) {
    const start = toDate(dateStr);
    if (!start || !REPEAT_LABELS[repeat]) return '';
    const fits = (s) => s > toStr(start) && (!notBefore || s >= notBefore);
    if (repeat === 'monthly') {
      const day = Number(anchor) >= 1 && Number(anchor) <= 31 ? Number(anchor) : start.getDate();
      for (let i = 0; i < 1200; i += 1) {
        const last = new Date(start.getFullYear(), start.getMonth() + i + 1, 0).getDate();
        const s = toStr(new Date(start.getFullYear(), start.getMonth() + i, Math.min(day, last)));
        if (fits(s)) return s;
      }
      return '';
    }
    let next = addDays(toStr(start), 1);
    if (notBefore && next < notBefore) next = notBefore;
    if (repeat === 'weekly') {
      const hasAnchor = anchor !== null && anchor !== undefined && Number(anchor) >= 0 && Number(anchor) <= 6;
      const dow = hasAnchor ? Number(anchor) : start.getDay();
      while (toDate(next).getDay() !== dow) next = addDays(next, 1);
    }
    return next;
  }

  /**
   * Tạo việc của lần kế tiếp. Id suy ra từ chuỗi + ngày, nên hai máy cùng tick cũng chỉ ra một việc.
   * Trả về null nếu không lặp, hoặc chuỗi đã có sẵn một việc chưa xong.
   */
  function nextOccurrence(task, tasks, deletedIds, todayStr, now) {
    const repeat = repeatOf(task);
    const date = taskDate(task);
    if (!repeat || !date || task.gymType) return null;
    const rootId = task.repeatId || task.id;
    const list = Array.isArray(tasks) ? tasks : [];
    if (list.some((t) => t && t.id !== task.id && !t.completed && (t.repeatId || t.id) === rootId)) return null;

    const anchor = task.repeatDay ?? repeatAnchor(date, repeat);
    const nextDate = nextRepeatDate(date, repeat, anchor, todayStr);
    if (!nextDate) return null;
    const id = `${rootId}_r${nextDate.replace(/-/g, '')}`;
    if (list.some((t) => t && t.id === id) || (Array.isArray(deletedIds) && deletedIds.includes(id))) return null;

    const next = {
      ...task,
      id,
      repeat,
      repeatId: rootId,
      repeatDay: anchor,
      date: nextDate,
      dateKey: nextDate,
      completed: false,
      completedAt: null,
      createdAt: now,
      updatedAt: now
    };
    delete next.recurring;
    if (task.dueDate !== undefined) next.dueDate = nextDate;
    if (Array.isArray(task.subtasks)) next.subtasks = task.subtasks.map((s) => ({ ...s, completed: false }));
    return next;
  }

  /**
   * Bỏ phần lặp lại/mặc định mà cả hai bên tự dựng lại được khi đọc.
   * Bài tập cũ đã xong thì bỏ thêm ghi chú tự sinh ("Máy: ... | Thay thế: ..."). Không đổi `updatedAt`.
   */
  function compactTask(task, isOld) {
    const out = {};
    const date = task.date || task.dateKey || '';
    const time = task.time || task.dueTime || '';
    Object.keys(task).forEach((key) => {
      const v = task[key];
      if (key === 'id' || key === 'title' || key === 'completed' || key === 'updatedAt') { out[key] = v; return; }
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) return;
      if ((key === 'dateKey' || key === 'dueDate') && v === date && task.date) return;
      if (key === 'dueTime' && v === time && task.time) return;
      if ((key === 'repeat' || key === 'recurring') && v === 'none') return;
      if (key === 'priority' && v === 'medium') return;
      if (key === 'gymIsKey' && v === false) return;
      if (key === 'gymSetChecks' && Array.isArray(v) && Number(task.gymSets) === v.length
        && (task.completed ? v.every(Boolean) : !v.some(Boolean))) return;
      if (key === 'note' && isOld && task.gymType === 'exercise' && /^Máy: /.test(v)) return;
      out[key] = v;
    });
    return out;
  }

  // Các ô có giá trị riêng cho từng việc; còn lại (tên bài, máy, ngày...) lặp nhiều nên chỉ ghi một lần rồi trỏ số
  const UNIQUE_KEYS = new Set(['note', 'completedAt']);

  // Mã việc thường chứa sẵn ngày và giờ tạo: "task_gym_ex_2026-10-01_legs_a_3_1798130836451_0" -> "task_gym_ex_{d}_legs_a_3_{0}_0"
  const idToPattern = (id, date, createdAt) => String(id)
    .split(date).join('{d}')
    .replace(/\d{13}/, (n) => (Math.abs(Number(n) - createdAt) < 1000 ? `{${Number(n) - createdAt}}` : n));
  const patternToId = (pattern, date, createdAt) => String(pattern)
    .replace(/\{(-?\d+)\}/, (_, delta) => String(createdAt + Number(delta)))
    .split('{d}').join(date);
  const isoOf = (ms) => { const d = new Date(ms); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };

  /** Việc đã xong quá 45 ngày được gói dạng bảng trong `packed`; phần còn lại để nguyên trong `tasks` */
  function compactData(data, todayStr) {
    const cutoff = addDays(todayStr, -SLIM_AFTER_DAYS);
    const recent = [];
    const tables = new Map();
    const words = {};
    (Array.isArray(data.tasks) ? data.tasks : []).forEach((task) => {
      const date = taskDate(task);
      if (!task.completed || !date || date >= cutoff) {
        recent.push(compactTask(task, false));
        return;
      }
      const slim = compactTask(task, true);
      const created = Number(slim.createdAt) || 0;
      const pattern = idToPattern(slim.id, slim.date, created);
      if (typeof slim.id === 'string' && patternToId(pattern, slim.date, created) === slim.id) slim.id = pattern;
      else slim.id = { raw: slim.id };
      if (typeof slim.updatedAt === 'number' && slim.completedAt === isoOf(slim.updatedAt)) slim.completedAt = 0;
      const keys = Object.keys(slim).sort();
      const shape = keys.join(',');
      if (!tables.has(shape)) tables.set(shape, { keys, rows: [] });
      tables.get(shape).rows.push(keys.map((key) => {
        const v = slim[key];
        if (typeof v !== 'string' || UNIQUE_KEYS.has(key)) return v;
        const list = Object.prototype.hasOwnProperty.call(words, key) ? words[key] : (words[key] = { index: new Map() });
        if (!list.index.has(v)) list.index.set(v, list.index.size);
        return [list.index.get(v)];
      }));
    });
    const out = { ...data, tasks: recent };
    delete out.packed;
    if (tables.size > 0) {
      const dict = {};
      Object.keys(words).forEach((key) => { dict[key] = [...words[key].index.keys()]; });
      out.packed = { v: 1, dict, tables: [...tables.values()] };
    }
    return out;
  }

  /** Mở lại `packed` thành việc bình thường. Dữ liệu chưa gói thì trả về y nguyên. */
  function expandData(data) {
    if (!data || typeof data !== 'object' || !data.packed) return data;
    const { packed, ...rest } = data;
    const tasks = Array.isArray(rest.tasks) ? rest.tasks.slice() : [];
    const seen = new Set(tasks.map((t) => t && t.id));
    const dict = packed.dict || {};
    (Array.isArray(packed.tables) ? packed.tables : []).forEach((table) => {
      (table.rows || []).forEach((row) => {
        const task = {};
        table.keys.forEach((key, i) => {
          const v = row[i];
          // Mảng một phần tử số ở cột có trong từ điển = trỏ tới từ điển
          task[key] = Array.isArray(v) && dict[key] && v.length === 1 && typeof v[0] === 'number' ? dict[key][v[0]] : v;
        });
        task.id = task.id && typeof task.id === 'object' ? task.id.raw : patternToId(task.id, task.date, Number(task.createdAt) || 0);
        if (task.completedAt === 0) task.completedAt = isoOf(task.updatedAt);
        if (!task.id || seen.has(task.id)) return;
        seen.add(task.id);
        tasks.push(task);
      });
    });
    return { ...rest, tasks };
  }
  /** "90s" -> 90, "2.5-3p" -> 150 (lấy mức thấp), "60-90s" -> 60, "90s-2p" -> 90, "-" -> 0 */
  function restSeconds(text) {
    const s = String(text || '').toLowerCase().replace(/,/g, '.');
    const m = /(\d+(?:\.\d+)?)\s*(giây|phút|s|p|m)?/.exec(s);
    if (!m) return 0;
    const unit = m[2] || (/(giây|phút|s|p|m)/.exec(s.slice(m.index)) || [])[1] || 's';
    const seconds = Math.round(Number(m[1]) * (/^[pm]/.test(unit) ? 60 : 1));
    return seconds > 0 ? Math.min(seconds, 1800) : 0;
  }

  /** "Dumbbell Bench Press / Smith Flat Press (nếu tập cáp)" -> hai bài riêng */
  function altOptions(alt) {
    const text = String(alt || '').replace(/\s*\((?:nếu|tập)[^)]*\)/gi, '').trim();
    if (!text || /^(cắt|có thể|ngủ|thay|giãn|nghỉ)(\s|$)/i.test(text)) return [];
    const parts = text.split(/\s+\/\s+|\s+hoặc\s+/i).map((p) => p.trim()).filter(Boolean);
    const names = parts.some((p) => !p.includes(' ')) ? [text] : parts;
    return [...new Set(names)];
  }

  /** Mã riêng cho bài thay thế, để mức tạ của nó không lẫn vào lịch sử bài gốc */
  function altExerciseId(name) {
    const slug = String(name || '').toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return `alt_${slug}`;
  }

  const TaskTools = {
    REPEAT_LABELS, repeatOf, repeatAnchor, nextRepeatDate, nextOccurrence,
    compactTask, compactData, expandData, restSeconds, altOptions, altExerciseId
  };
  root.TaskTools = TaskTools;
  if (typeof module !== 'undefined' && module.exports) module.exports = TaskTools;
})(typeof window !== 'undefined' ? window : globalThis);
