import { theme, val, valV } from './_kit.js';

const THEMES = {
  royal: { accent: '#1d3a8a', accent2: '#3b82f6', tint: '#eff4ff', ink: '#0f172a', muted: '#64748b', line: '#dbe3f3' },
  crimson: { accent: '#9f1239', accent2: '#f43f5e', tint: '#fff1f3', ink: '#1f1720', muted: '#6b7280', line: '#f3d6dc' },
  forest: { accent: '#14532d', accent2: '#22c55e', tint: '#effaf2', ink: '#0f1a14', muted: '#64748b', line: '#d3eadb' }
};
const GRADE_COL = { A: '#16a34a', B: '#2563eb', C: '#d97706', D: '#ea580c', E: '#dc2626', F: '#b91c1c' };
const gradeOf = (n) => n >= 80 ? 'A' : n >= 70 ? 'B' : n >= 60 ? 'C' : n >= 50 ? 'D' : n >= 40 ? 'E' : 'F';
const remark = { A: 'Excellent', B: 'Very good', C: 'Good', D: 'Satisfactory', E: 'Weak', F: 'Fail' };

export default {
  themes: THEMES,
  title: 'Report card',
  description: 'Student report card: header, student details, subject table with grade chips, performance bars, summary tiles, comments and grading key. The school logo is a replaceable image asset from the builder gallery. Themes: royal, crimson, forest.',
  docOptions: { size: 'A4', margin: 0, title: 'Report Card' },
  sample: {
    school: 'Northfield Academy', logo: null, motto: 'Knowledge · Integrity · Service', term: 'Second Term', year: '2025 / 2026',
    student: { name: 'Naomi Ewane', id: 'NA-2024-0381', class: 'Form 4 Science', age: 15, gender: 'Female' },
    subjects: [
      { name: 'Mathematics', ca: 27, exam: 62 }, { name: 'English Language', ca: 24, exam: 58 }, { name: 'Physics', ca: 26, exam: 55 },
      { name: 'Chemistry', ca: 22, exam: 49 }, { name: 'Biology', ca: 28, exam: 64 }, { name: 'Computer Science', ca: 29, exam: 68 },
      { name: 'French', ca: 20, exam: 47 }, { name: 'Geography', ca: 23, exam: 52 }, { name: 'Citizenship', ca: 25, exam: 56 }
    ],
    rank: '4 / 46', attendance: '96%', conduct: 'Very good',
    teacherComment: 'Naomi is a diligent and curious student who contributes thoughtfully in class. With a little more practice in French oral work she can reach the top of her form.',
    principalComment: 'A commendable term. Keep up the consistent effort.',
    nextTerm: 'Third term begins on April 6, 2026', teacher: 'Mrs. A. Fonkeu', principal: 'Dr. H. Okoro'
  },
  validate(d, ctx) {
    for (const f of ['school', 'motto', 'term', 'year', 'rank', 'attendance', 'conduct', 'teacherComment', 'principalComment', 'nextTerm', 'teacher', 'principal']) {
      d[f] = val(d, f, { kind: 'string', required: true }, ctx);
    }
    d.logo = val(d, 'logo', { allowNull: true }, ctx);
    d.student = val(d, 'student', { kind: 'object', required: true }, ctx);
    for (const f of ['name', 'id', 'class', 'gender']) d.student[f] = val(d.student, f, { label: `student.${f}`, kind: 'string', required: true }, ctx);
    d.student.age = val(d.student, 'age', { label: 'student.age', kind: 'number', required: true }, ctx);
    d.subjects = val(d, 'subjects', { kind: 'array', required: true }, ctx);
    d.subjects = d.subjects.map((s, i) => {
      const o = typeof s === 'object' && s !== null ? s : {};
      return {
        name: val(o, 'name', { label: `subjects[${i}].name`, kind: 'string', required: true }, ctx),
        ca: val(o, 'ca', { label: `subjects[${i}].ca`, kind: 'number', required: true }, ctx),
        exam: val(o, 'exam', { label: `subjects[${i}].exam`, kind: 'number', required: true }, ctx)
      };
    });
    return d;
  },
  render(doc, d, o = {}) {
    const T = theme(THEMES, o.theme, 'royal');
    let p = doc.addPage();
    const W = p.width, H = p.height, L = 40, R = W - 40, CW = R - L;
    // header
    p.rect(0, 0, W, 138, { fill: p.linearGradient([T.accent, T.accent2], { angle: 110 }) });
    p.circle(W - 30, 0, 130, { fill: '#fff', opacity: 0.07 });
    p.circle(W - 150, 130, 70, { fill: '#fff', opacity: 0.06 });
    // a logo image asset replaces the school initial in the header when set
    if (d.logo) {
      p.rect(L + 6, 30, 52, 52, { rx: 10, fill: '#fff' });
      p.image(d.logo, L + 10, 34, 44, 44, { fit: 'contain' });
    } else {
      p.circle(L + 32, 56, 26, { fill: '#fff', opacity: 0.95 });
      p.text(d.school[0], L + 32, 66, { align: 'center', font: 'Playfair Display', bold: true, size: 30, color: T.accent });
    }
    p.text(d.school, L + 76, 52, { font: 'Playfair Display', bold: true, size: 26, color: '#fff' });
    p.text(d.motto.toUpperCase(), L + 77, 72, { font: 'Poppins', size: 8, letterSpacing: 2, color: '#dbeafe' });
    p.text('STUDENT REPORT CARD', L, 114, { font: 'Poppins', bold: true, size: 13, letterSpacing: 4, color: '#fff' });
    p.text(`${d.term}  ·  ${d.year}`, R, 114, { align: 'right', font: 'Poppins', size: 11.5, color: '#e0e7ff' });
    // student card
    const sy = 158;
    p.rect(L, sy, CW, 84, { rx: 10, fill: T.tint, stroke: T.line, strokeWidth: 1 });
    const fields = [['STUDENT', d.student.name], ['ADMISSION NO.', d.student.id], ['CLASS', d.student.class], ['AGE', String(d.student.age)], ['GENDER', d.student.gender], ['TERM', d.term]];
    fields.forEach(([k, v], i) => {
      const col = i % 3, row = Math.floor(i / 3), x = L + 18 + col * (CW - 36) / 3, y = sy + 28 + row * 34;
      p.text(k, x, y - 8, { font: 'Poppins', bold: true, size: 7.5, letterSpacing: 1.6, color: T.accent2 });
      p.text(v, x, y + 7, { font: 'Poppins', size: 11.5, bold: i === 0, color: T.ink });
    });
    // subjects
    const subs = d.subjects.map(s => ({ ...s, total: s.ca + s.exam }));
    const rows = subs.map(s => { const g = gradeOf(s.total); return { name: s.name, ca: s.ca, exam: s.exam, total: { text: s.total, bold: true }, grade: { text: g, fill: GRADE_COL[g], color: '#fff', bold: true, align: 'center' }, remark: remark[g] }; });
    const t = p.table({ x: L, y: 262, width: CW, font: 'Poppins', fontSize: 10, padding: [9.5, 10], zebra: T.tint, border: T.line,
      // Leave room for the bars/tiles/comments/key/footer below the table;
      // past this limit the table paginates (auto) or is governed by
      // onOverflow (off) instead of running off the page.
      bottom: H - 440,
      columns: [{ key: 'name', title: 'Subject', width: '2.2*' }, { key: 'ca', title: 'CA /30', width: 62, align: 'center' }, { key: 'exam', title: 'Exam /70', width: 70, align: 'center' },
        { key: 'total', title: 'Total /100', width: 76, align: 'center' }, { key: 'grade', title: 'Grade', width: 56, align: 'center' }, { key: 'remark', title: 'Remark', width: '1*' }],
      rows, headerStyle: { fill: T.accent, fontSize: 9 } });
    p = t.page; // the table may have paginated: keep drawing on its last page
    // bars + tiles
    const avg = subs.reduce((a, s) => a + s.total, 0) / subs.length;
    let y = t.y + 22;
    p.text('PERFORMANCE BY SUBJECT', L, y, { font: 'Poppins', bold: true, size: 8.5, letterSpacing: 2, color: T.accent });
    const bx = L + 118, bw = 230;
    subs.forEach((s, i) => {
      const yy = y + 16 + i * 17.5;
      p.text(s.name, L, yy + 8, { font: 'Poppins', size: 8, color: T.muted });
      p.rect(bx, yy, bw, 8, { rx: 4, fill: '#e5e7eb' });
      p.rect(bx, yy, bw * s.total / 100, 8, { rx: 4, fill: p.linearGradient([T.accent, T.accent2], { angle: 90 }) });
      p.text(String(s.total), bx + bw + 8, yy + 8, { font: 'Poppins', size: 8, bold: true, color: T.ink });
    });
    const tiles = [['AVERAGE', avg.toFixed(1) + '%'], ['CLASS RANK', d.rank], ['ATTENDANCE', d.attendance], ['CONDUCT', d.conduct]];
    const tx = L + 118 + bw + 40, tw = (R - tx - 12) / 2;
    tiles.forEach(([k, v], i) => {
      const x = tx + (i % 2) * (tw + 12), yy = y + 14 + Math.floor(i / 2) * 78;
      p.rect(x, yy, tw, 66, { rx: 10, fill: i === 0 ? p.linearGradient([T.accent, T.accent2], { angle: 120 }) : T.tint, stroke: i === 0 ? 'none' : T.line });
      p.text(k, x + 12, yy + 22, { font: 'Poppins', bold: true, size: 7.5, letterSpacing: 1.6, color: i === 0 ? '#dbeafe' : T.accent2 });
      p.text(v, x + 12, yy + 50, { font: 'Poppins', bold: true, size: i === 3 ? 13 : 19, color: i === 0 ? '#fff' : T.ink });
    });
    y += 16 + subs.length * 17.5 + 14;
    // comments
    const cw = (CW - 16) / 2;
    [['CLASS TEACHER’S COMMENT', d.teacherComment, d.teacher], ['PRINCIPAL’S COMMENT', d.principalComment, d.principal]].forEach(([k, txt, who], i) => {
      const x = L + i * (cw + 16);
      p.rect(x, y, cw, 118, { rx: 10, fill: '#fff', stroke: T.line, strokeWidth: 1.2 });
      p.text(k, x + 14, y + 22, { font: 'Poppins', bold: true, size: 8, letterSpacing: 1.6, color: T.accent });
      p.textBlock(txt, { x: x + 14, y: y + 32, width: cw - 28, font: 'Lora', italic: true, size: 11, lineHeight: 1.45, color: '#374151' });
      p.line(x + 14, y + 100, x + 130, y + 100, { stroke: '#9ca3af', strokeWidth: 0.8 });
      p.text(who, x + 14, y + 112, { font: 'Poppins', size: 8, color: T.muted });
    });
    // grading key + footer
    y += 138;
    p.text('GRADING KEY', L, y, { font: 'Poppins', bold: true, size: 8, letterSpacing: 2, color: T.accent });
    [['A', '80–100'], ['B', '70–79'], ['C', '60–69'], ['D', '50–59'], ['E', '40–49'], ['F', '0–39']].forEach(([g, r], i) => {
      const x = L + 92 + i * 74;
      p.rect(x, y - 12, 18, 16, { rx: 4, fill: GRADE_COL[g] });
      p.text(g, x + 9, y, { align: 'center', font: 'Poppins', bold: true, size: 9, color: '#fff' });
      p.text(r, x + 24, y, { font: 'Poppins', size: 8.5, color: T.muted });
    });
    p.line(L, H - 56, R, H - 56, { stroke: T.line, strokeWidth: 1 });
    p.text(d.nextTerm, L, H - 36, { font: 'Poppins', size: 9, color: T.muted });
    p.text('Generated by Folio', R, H - 36, { align: 'right', font: 'Poppins', size: 8, color: '#9ca3af' });
    p.rect(0, H - 8, W, 8, { fill: p.linearGradient([T.accent, T.accent2], { angle: 90 }) });
  }
};
