// Native-text PDF for the Security Duty Roster.
//
// Why not html2canvas: it renders cell text lower than the browser preview
// (baseline offset), so in the actual PDF the text merged with the row's
// bottom line and the top of the cell stayed empty — compensation padding
// never landed reliably on the user's phone. Drawing the tables directly
// with jsPDF puts every text baseline at the exact vertical centre of its
// cell, identically on every device. Layout (pages, chunks, column widths,
// row height, fonts) mirrors the on-screen preview 1:1.

export type RosterPdfRow = { date: string; bd1: string; first: string; bd2: string; second: string; sby: string };
export type RosterPdfChunk = {
  title: string; cont: boolean; rows: RosterPdfRow[];
  firstLabel: string; secondLabel: string; rmks: string; showBd: boolean;
};
export type RosterPdfPage = { chunks: RosterPdfChunk[]; patrol: boolean };

const PX = 25.4 / 96; // css px -> mm
const PT = 25.4 / 72; // pt -> mm

export async function buildRosterPdfBlob(opts: {
  paperSize: string;
  orientation: 'portrait' | 'landscape';
  pageW: number; // mm
  pageH: number; // mm
  marginMm: number;
  fontSize: number; // pt
  dtLabel: string; // "19 Dec 26 TO 02 Jan 27"
  patrolDateLabel: string; // "19 Dec 26 to 25 Dec 26"
  colWidths: number[]; // % of content width, 8 columns
  pages: RosterPdfPage[];
}): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const { pageW, pageH, marginMm, fontSize } = opts;
  const pdf = new jsPDF({ orientation: opts.orientation, unit: 'mm', format: opts.paperSize as any });
  const padTop = Math.max(3, marginMm / 2);
  const x0 = marginMm;
  const contentW = pageW - marginMm * 2;
  const rowH = (Math.round((fontSize * 4) / 3) + 9) * PX; // same fixed row height as preview
  const headH = (2 * fontSize * 1.12) * PT + 8 * PX + 0.26; // 2-line shift heading + padding + border
  const patrolHeadH = fontSize * 1.12 * PT + 8 * PX + 0.26;
  const colX: number[] = [];
  const colW: number[] = [];
  {
    let x = x0;
    for (const pct of opts.colWidths) { const w = (pct / 100) * contentW; colX.push(x); colW.push(w); x += w; }
  }

  const setFont = (sizePt: number, bold = false) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(sizePt);
  };
  // Draw text with its visual centre exactly at yCenter.
  // jsPDF baseline:'middle' centres the em box; Arial caps/digits sit a
  // touch above em centre, so nudge down by a small fraction of font size
  // (verified by rendering the PDF and measuring ink vs cell borders).
  const textCentered = (str: string, x: number, yCenter: number, align: 'left' | 'center', sizePt: number) => {
    if (!str) return;
    pdf.text(str, x, yCenter + sizePt * PT * -0.05, { align, baseline: 'middle' } as any);
  };
  // Shrink font (min 9pt) until text fits maxW; returns size used.
  const fitSize = (str: string, maxW: number, bold: boolean, base = fontSize) => {
    let size = base;
    setFont(size, bold);
    while (size > Math.max(7, fontSize - 2) && pdf.getTextWidth(str) > maxW) { size -= 0.5; setFont(size, bold); }
    return size;
  };
  const cellText = (str: string, col: number, span: number, yTop: number, h: number, align: 'left' | 'center', bold = false) => {
    const w = colW.slice(col, col + span).reduce((a, b) => a + b, 0);
    const size = fitSize(str, w - 4 * PX, bold);
    setFont(size, bold);
    pdf.setTextColor(0, 0, 0);
    textCentered(str, align === 'center' ? colX[col] + w / 2 : colX[col] + 2 * PX, yTop + h / 2, align, size);
  };
  // Multi-line block centred vertically in [yTop, yTop+h].
  const blockText = (lines: string[], col: number, span: number, yTop: number, h: number, bold = false, lineFactor = 1) => {
    const w = colW.slice(col, col + span).reduce((a, b) => a + b, 0);
    const size = Math.min(...lines.map(l => fitSize(l, w - 4 * PX, bold)));
    setFont(size, bold);
    pdf.setTextColor(0, 0, 0);
    const lineH = size * PT * lineFactor;
    const startY = yTop + h / 2 - ((lines.length - 1) * lineH) / 2;
    lines.forEach((l, i) => textCentered(l, colX[col] + w / 2, startY + i * lineH, 'center', size));
  };
  const rect = (x: number, y: number, w: number, h: number) => {
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.25);
    pdf.rect(x, y, w, h);
  };
  const confidential = (yCenter: number) => {
    setFont(fontSize, true);
    pdf.setTextColor(0x80, 0x80, 0x80);
    try { (pdf as any).setCharSpace(0.53); } catch {}
    textCentered('CONFIDENTIAL', pageW / 2, yCenter, 'center', fontSize);
    try { (pdf as any).setCharSpace(0); } catch {}
    pdf.setTextColor(0, 0, 0);
  };

  const shiftLines = (label: string): string[] => {
    const m = label.match(/^(.*?)\s*(\(.*\))$/);
    return m ? [m[1], m[2]] : [label];
  };

  opts.pages.forEach((page, pi) => {
    if (pi > 0) pdf.addPage(opts.paperSize as any, opts.orientation);
    let y = padTop;
    const confH = fontSize * 1.1 * PT;
    confidential(y + confH / 2);
    y += confH;
    if (pi === 0) {
      y += 0.5;
      const titlePt = fontSize + 4;
      const titleH = titlePt * 1.17 * PT;
      setFont(titlePt, true);
      pdf.setTextColor(0, 0, 0);
      textCentered('SECURITY DUTY ROSTER', pageW / 2, y + titleH / 2, 'center', titlePt);
      const tw = pdf.getTextWidth('SECURITY DUTY ROSTER');
      pdf.setDrawColor(0, 0, 0); pdf.setLineWidth(0.35);
      const uy = y + titleH / 2 + titlePt * PT * 0.42;
      pdf.line(pageW / 2 - tw / 2, uy, pageW / 2 + tw / 2, uy);
      y += titleH;
      const lineH = fontSize * 1.17 * PT;
      setFont(fontSize, true);
      textCentered('BAF STATION SUDHARAM', pageW / 2, y + lineH / 2, 'center', fontSize);
      y += lineH + 1;
      textCentered(`DT: ${opts.dtLabel}`, pageW / 2, y + lineH / 2, 'center', fontSize);
      y += lineH;
    }

    for (const chunk of page.chunks) {
      y += 2.5;
      const postH = fontSize * 1.17 * PT;
      setFont(fontSize, true);
      pdf.setTextColor(0, 0, 0);
      textCentered(`Duty Post: ${chunk.title}${chunk.cont ? ' (Contd)' : ''}`, x0, y + postH / 2, 'left', fontSize);
      y += postH + 1;
      const tableY = y;
      const n = chunk.rows.length;
      const bodyH = n * rowH;
      // Header
      const headCols: { col: number; span: number; lines: string[] }[] = chunk.showBd
        ? [
            { col: 0, span: 1, lines: ['Date'] },
            { col: 1, span: 1, lines: ['BD NO'] },
            { col: 2, span: 1, lines: shiftLines(chunk.firstLabel) },
            { col: 3, span: 1, lines: ['BD NO'] },
            { col: 4, span: 1, lines: shiftLines(chunk.secondLabel) },
            { col: 5, span: 1, lines: ['S/by'] },
            { col: 6, span: 1, lines: ['Duty Offr'] },
            { col: 7, span: 1, lines: ['Rmks'] },
          ]
        : [
            { col: 0, span: 1, lines: ['Date'] },
            { col: 1, span: 2, lines: shiftLines(chunk.firstLabel) },
            { col: 3, span: 2, lines: shiftLines(chunk.secondLabel) },
            { col: 5, span: 1, lines: ['S/by'] },
            { col: 6, span: 1, lines: ['Duty Offr'] },
            { col: 7, span: 1, lines: ['Rmks'] },
          ];
      for (const hc of headCols) {
        const w = colW.slice(hc.col, hc.col + hc.span).reduce((a, b) => a + b, 0);
        rect(colX[hc.col], tableY, w, headH);
        blockText(hc.lines, hc.col, hc.span, tableY, headH, true, 1.12);
      }
      // Body rows
      chunk.rows.forEach((r, i) => {
        const ry = tableY + headH + i * rowH;
        rect(colX[0], ry, colW[0], rowH);
        cellText(r.date, 0, 1, ry, rowH, 'left');
        if (chunk.showBd) {
          rect(colX[1], ry, colW[1], rowH);
          cellText(r.bd1, 1, 1, ry, rowH, 'center');
          rect(colX[2], ry, colW[2], rowH);
          cellText(r.first, 2, 1, ry, rowH, 'left');
          rect(colX[3], ry, colW[3], rowH);
          cellText(r.bd2, 3, 1, ry, rowH, 'center');
          rect(colX[4], ry, colW[4], rowH);
          cellText(r.second, 4, 1, ry, rowH, 'left');
        } else {
          rect(colX[1], ry, colW[1] + colW[2], rowH);
          cellText(r.first, 1, 2, ry, rowH, 'left');
          rect(colX[3], ry, colW[3] + colW[4], rowH);
          cellText(r.second, 3, 2, ry, rowH, 'left');
        }
        rect(colX[5], ry, colW[5], rowH);
        cellText(r.sby, 5, 1, ry, rowH, 'left');
      });
      // Duty Offr / Rmks: one tall merged-look cell each, text block centred.
      const mergedY = tableY + headH;
      rect(colX[6], mergedY, colW[6], bodyH);
      blockText(['WO', 'Mehedee'], 6, 1, mergedY, bodyH, false, 1.15);
      rect(colX[7], mergedY, colW[7], bodyH);
      const rmksLines = chunk.rmks === '-'
        ? ['-']
        : ['01xRifle (BD 08)', 'with 08xRds Live &', '02xRds Blank Cart', 'for each shift'];
      blockText(rmksLines, 7, 1, mergedY, bodyH, false, 1.15);
      y = tableY + headH + bodyH;
    }

    if (page.patrol) {
      y += 2.5;
      const postH = fontSize * 1.17 * PT;
      setFont(fontSize, true);
      pdf.setTextColor(0, 0, 0);
      textCentered('Patrol Duty', x0, y + postH / 2, 'left', fontSize);
      y += postH + 1;
      // Date column autofit (same proportion formula as preview).
      const textEm = (t: string): number => [...(t || '')].reduce((a, ch) => a + (/[0-9]/.test(ch) ? 0.556 : ch === ' ' ? 0.28 : /[A-Z]/.test(ch) ? 0.72 : /[iljtf.,'/()]/.test(ch) ? 0.32 : /[mwMW]/.test(ch) ? 0.88 : 0.52), 0);
      const dateEm = textEm(opts.patrolDateLabel);
      const dateW = ((dateEm + 0.5) / (dateEm + textEm('Flt Lt Ahsan/WO Mehedee/Sgt Yusuf') + 1)) * contentW;
      rect(x0, y, dateW, patrolHeadH);
      rect(x0 + dateW, y, contentW - dateW, patrolHeadH);
      setFont(fontSize, true);
      textCentered('Date', x0 + dateW / 2, y + patrolHeadH / 2, 'center', fontSize);
      textCentered('Duty Pers', x0 + dateW + (contentW - dateW) / 2, y + patrolHeadH / 2, 'center', fontSize);
      y += patrolHeadH;
      rect(x0, y, dateW, rowH);
      rect(x0 + dateW, y, contentW - dateW, rowH);
      setFont(fontSize, false);
      textCentered(opts.patrolDateLabel, x0 + dateW / 2, y + rowH / 2, 'center', fontSize);
      textCentered('Flt Lt Ahsan/WO Mehedee/Sgt Yusuf', x0 + dateW + (contentW - dateW) / 2, y + rowH / 2, 'center', fontSize);
      y += rowH;
    }

    confidential(pageH - padTop - confH / 2);
  });

  return pdf.output('blob');
}
