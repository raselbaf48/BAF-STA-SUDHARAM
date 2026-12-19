import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { PaperSize, getPageDimensions, PageMarginType, getMarginSpec } from '../utils/pageSetup';
import {
  computePageSlices,
  measureDomLayoutGeometry,
  PageSliceSpec,
} from '../utils/paginationLayout';
import { FileText } from 'lucide-react';

interface PaginatedPaperPreviewProps {
  elementId: string;
  paperSize: PaperSize;
  orientation: 'portrait' | 'landscape';
  marginType?: PageMarginType;
  marginMm?: number;
  preserveColors?: boolean;
  /** Force entire document to stay proportionally fitted on 1 single page */
  forceSinglePage?: boolean;
  /** Any dependency key(s) that when changed should recompute page slices immediately */
  refreshKey?: string | number;
  bare?: boolean;
  children: React.ReactNode;
}

const INTERACTIVE_SELECTOR = 'button, a, [role="button"], li[title], div[title], td[title]';
const CONF_BAND_VISUAL_PX = 20;

interface PruneAndAnchorResult {
  interactiveMap: Map<HTMLElement, HTMLElement>;
  anchorClone: HTMLElement | null;
  origAnchorTopPx: number;
}

function pruneClonedPageSlice(
  origRoot: HTMLElement,
  cloneRoot: HTMLElement,
  srcTop: number,
  rectScaleY: number,
  sliceStartPx: number,
  sliceEndPx: number,
  isLastPage: boolean,
  activeTableElement: HTMLTableElement | null
): PruneAndAnchorResult {
  const interactiveMap = new Map<HTMLElement, HTMLElement>();
  let anchorClone: HTMLElement | null = null;
  let origAnchorTopPx = sliceStartPx;
  let bestAnchorDelta = Number.POSITIVE_INFINITY;

  const tryPickAnchor = (origEl: HTMLElement, cloneEl: HTMLElement, topPx: number, bottomPx: number, priorityBoost = 0) => {
    if (bottomPx <= sliceStartPx + 0.5) return;
    if (!isLastPage && topPx >= sliceEndPx - 0.5) return;
    if (topPx < sliceStartPx - 2) return;
    const score = topPx - sliceStartPx + priorityBoost;
    if (score < bestAnchorDelta) {
      bestAnchorDelta = score;
      anchorClone = cloneEl;
      origAnchorTopPx = topPx;
    }
  };

  const pruneTableElement = (origTbl: HTMLTableElement, cloneTbl: HTMLTableElement) => {
    const isSyncedActiveTbl = activeTableElement !== null && origTbl === activeTableElement;
    // Pair sections by TAG, never by child index: the cloned body table gets a
    // synced <colgroup> inserted before pruning, which shifts every index by
    // one. Index pairing then matched orig THEAD->clone COLGROUP (deleting the
    // colgroup) and orig TBODY->clone THEAD, so no body row was ever pruned
    // and page 2 repeated the table from Ser 1.
    const cloneByTag = new Map<string, HTMLElement[]>();
    Array.from(cloneTbl.children).forEach((child) => {
      const list = cloneByTag.get(child.tagName) || [];
      list.push(child as HTMLElement);
      cloneByTag.set(child.tagName, list);
    });
    const pairs: Array<[HTMLElement, HTMLElement]> = [];
    Array.from(origTbl.children).forEach((origChild) => {
      const match = cloneByTag.get(origChild.tagName)?.shift();
      if (match) pairs.push([origChild as HTMLElement, match]);
    });

    for (const [origSec, cloneSec] of pairs) {
      const secTag = origSec.tagName;
      if (secTag === 'COLGROUP' || secTag === 'COL' || secTag === 'STYLE') continue;
      if (secTag === 'THEAD') {
        const sr = origSec.getBoundingClientRect();
        const sBottom = (sr.bottom - srcTop) / rectScaleY;
        if (isSyncedActiveTbl || sBottom <= sliceStartPx + 0.5) {
          cloneSec.remove();
        } else {
          const sTop = (sr.top - srcTop) / rectScaleY;
          if (!isLastPage && sTop >= sliceEndPx - 0.5) {
            cloneSec.remove();
          } else {
            tryPickAnchor(origSec, cloneSec, sTop, sBottom, 0.25);
          }
        }
        continue;
      }

      if (secTag === 'TBODY' || secTag === 'TFOOT') {
        const trPairs: Array<[HTMLElement, HTMLElement]> = [];
        const trLen = Math.min(origSec.children.length, cloneSec.children.length);
        for (let r = 0; r < trLen; r++) {
          trPairs.push([origSec.children[r] as HTMLElement, cloneSec.children[r] as HTMLElement]);
        }
        for (const [origTr, cloneTr] of trPairs) {
          const trRect = origTr.getBoundingClientRect();
          if (trRect.height === 0 && trRect.width === 0) continue;
          const trTop = (trRect.top - srcTop) / rectScaleY;
          const trBottom = (trRect.bottom - srcTop) / rectScaleY;
          if (trBottom <= sliceStartPx + 1.5) { // row fully above slice: never repeat on next page
            cloneTr.remove();
          } else if (!isLastPage && trTop >= sliceEndPx - 0.5) {
            cloneTr.remove();
          } else {
            tryPickAnchor(origTr, cloneTr, trTop, trBottom, isSyncedActiveTbl ? -0.5 : 0);
          }
        }
        if (cloneSec.children.length === 0) {
          cloneSec.remove();
        }
      }
    }
  };

  const walkAndPrune = (origEl: HTMLElement, cloneEl: HTMLElement) => {
    if (origEl.matches && origEl.matches(INTERACTIVE_SELECTOR)) {
      interactiveMap.set(cloneEl, origEl);
    }

    const pairs: Array<[HTMLElement, HTMLElement]> = [];
    const len = Math.min(origEl.children.length, cloneEl.children.length);
    for (let i = 0; i < len; i++) {
      pairs.push([origEl.children[i] as HTMLElement, cloneEl.children[i] as HTMLElement]);
    }

    for (const [origChild, cloneChild] of pairs) {
      const tag = origChild.tagName;
      if (tag === 'STYLE' || tag === 'COLGROUP' || tag === 'COL' || tag === 'SCRIPT') continue;

      const rect = origChild.getBoundingClientRect();
      if (rect.height === 0 && rect.width === 0) {
        walkAndPrune(origChild, cloneChild);
        continue;
      }

      const topPx = (rect.top - srcTop) / rectScaleY;
      const bottomPx = (rect.bottom - srcTop) / rectScaleY;

      if (bottomPx <= sliceStartPx + 0.5) {
        cloneChild.remove();
        continue;
      }
      if (!isLastPage && topPx >= sliceEndPx - 0.5) {
        cloneChild.remove();
        continue;
      }

      if (tag === 'TABLE') {
        // Still map interactive elements inside kept rows
        const origInteractives = Array.from(origChild.querySelectorAll(INTERACTIVE_SELECTOR)) as HTMLElement[];
        const cloneInteractives = Array.from(cloneChild.querySelectorAll(INTERACTIVE_SELECTOR)) as HTMLElement[];
        const intLen = Math.min(origInteractives.length, cloneInteractives.length);
        for (let k = 0; k < intLen; k++) {
          interactiveMap.set(cloneInteractives[k], origInteractives[k]);
        }
        pruneTableElement(origChild as HTMLTableElement, cloneChild as HTMLTableElement);
        tryPickAnchor(origChild, cloneChild, topPx, bottomPx, 1);
        continue;
      }

      const spansTop = topPx < sliceStartPx - 0.5;
      const spansBottom = !isLastPage && bottomPx > sliceEndPx + 0.5;
      if ((spansTop || spansBottom) && origChild.children.length > 0) {
        if (origChild.matches && origChild.matches(INTERACTIVE_SELECTOR)) {
          interactiveMap.set(cloneChild, origChild);
        }
        walkAndPrune(origChild, cloneChild);
      } else {
        // Keep intact and wire interactive descendant map
        if (origChild.matches && origChild.matches(INTERACTIVE_SELECTOR)) {
          interactiveMap.set(cloneChild, origChild);
        }
        const origInteractives = Array.from(origChild.querySelectorAll(INTERACTIVE_SELECTOR)) as HTMLElement[];
        const cloneInteractives = Array.from(cloneChild.querySelectorAll(INTERACTIVE_SELECTOR)) as HTMLElement[];
        const intLen = Math.min(origInteractives.length, cloneInteractives.length);
        for (let k = 0; k < intLen; k++) {
          interactiveMap.set(cloneInteractives[k], origInteractives[k]);
        }
        tryPickAnchor(origChild, cloneChild, topPx, bottomPx, 0.5);
      }
    }
  };

  walkAndPrune(origRoot, cloneRoot);
  return { interactiveMap, anchorClone, origAnchorTopPx };
}

function buildSyncedRepeatedThead(
  origTbl: HTMLTableElement,
  origThead: HTMLTableSectionElement,
  srcEl: HTMLElement
): { tblWrap: HTMLDivElement; colWidths: number[]; tblWidth: number } {
  const srcRect = srcEl.getBoundingClientRect();
  const rectScaleX =
    srcEl.offsetWidth > 0 && srcRect.width > 0 ? srcRect.width / srcEl.offsetWidth : 1;
  const rectScaleY =
    srcEl.offsetHeight > 0 && srcRect.height > 0 ? srcRect.height / srcEl.offsetHeight : 1;

  const tblRect = origTbl.getBoundingClientRect();
  const tblLeftOffset = Math.max(0, (tblRect.left - srcRect.left) / rectScaleX);
  const tblWidth = Math.max(1, tblRect.width / rectScaleX);

  // Build 2D cell grid across all rows of origTbl to measure true column widths accurately
  const occupied: boolean[][] = [];
  let totalCols = 0;
  const tbodyColWidths: number[] = [];
  const theadColWidths: number[] = [];
  const tbodyRowSet = new Set<HTMLTableRowElement>(
    Array.from(origTbl.tBodies).flatMap((tb) => Array.from(tb.rows))
  );
  const allRows = Array.from(origTbl.rows);

  allRows.forEach((tr, rIdx) => {
    if (!occupied[rIdx]) occupied[rIdx] = [];
    let cIdx = 0;
    const isTbodyRow = tbodyRowSet.has(tr);
    Array.from(tr.cells).forEach((cell) => {
      while (occupied[rIdx][cIdx]) cIdx++;
      const cs = Math.max(1, cell.colSpan || 1);
      const rs = Math.max(1, cell.rowSpan || 1);
      for (let r = rIdx; r < rIdx + rs; r++) {
        if (!occupied[r]) occupied[r] = [];
        for (let c = cIdx; c < cIdx + cs; c++) {
          occupied[r][c] = true;
        }
      }
      if (cs === 1) {
        const cr = cell.getBoundingClientRect();
        if (cr.width > 0) {
          const measuredW = cr.width / rectScaleX;
          if (isTbodyRow && !tbodyColWidths[cIdx]) {
            tbodyColWidths[cIdx] = measuredW;
          } else if (!isTbodyRow && !theadColWidths[cIdx]) {
            theadColWidths[cIdx] = measuredW;
          }
        }
      }
      totalCols = Math.max(totalCols, cIdx + cs);
      cIdx += cs;
    });
  });

  const colWidths: number[] = [];
  for (let c = 0; c < totalCols; c++) {
    colWidths[c] = tbodyColWidths[c] || theadColWidths[c] || tblWidth / Math.max(1, totalCols);
  }

  // Normalize sum(colWidths) unconditionally to exact rendered tblWidth to prevent cumulative border-collapse drift
  const sumW = colWidths.reduce((acc, w) => acc + w, 0);
  if (sumW > 0) {
    const ratio = tblWidth / sumW;
    for (let c = 0; c < colWidths.length; c++) {
      colWidths[c] *= ratio;
    }
  }

  // Exact px width/offset of the original table: 100% here spans the full
  // content stack, while the body table sits inside the source padding, so
  // the repeated heading rendered wider than (and offset from) the body.
  const tblWrap = document.createElement('div');
  tblWrap.style.width = `${tblWidth}px`;
  tblWrap.style.marginLeft = `${tblLeftOffset}px`;
  tblWrap.style.overflow = 'visible';

  const clonedTbl = origTbl.cloneNode(false) as HTMLTableElement;
  clonedTbl.style.width = `${tblWidth}px`;
  clonedTbl.style.minWidth = `${tblWidth}px`;
  clonedTbl.style.maxWidth = `${tblWidth}px`;
  clonedTbl.style.tableLayout = 'fixed';
  clonedTbl.style.borderCollapse = 'collapse';
  clonedTbl.style.margin = '0';

  const colgroup = document.createElement('colgroup');
  for (let c = 0; c < totalCols; c++) {
    const col = document.createElement('col');
    const wStr = `${((colWidths[c] / Math.max(1, tblWidth)) * 100).toFixed(4)}%`;
    col.style.width = wStr;
    colgroup.appendChild(col);
  }
  clonedTbl.appendChild(colgroup);

  const clonedThead = origThead.cloneNode(true) as HTMLTableSectionElement;
  const origHeadRows = Array.from(origThead.rows);
  const clonedHeadRows = Array.from(clonedThead.rows);
  const headOccupied: boolean[][] = [];
  origHeadRows.forEach((origRow, rIdx) => {
    const clonedRow = clonedHeadRows[rIdx];
    if (!clonedRow) return;
    if (!headOccupied[rIdx]) headOccupied[rIdx] = [];
    const origRowH = origRow.getBoundingClientRect().height / rectScaleY;
    if (origRowH > 0) {
      clonedRow.style.height = `${origRowH.toFixed(2)}px`;
    }
    const origCells = Array.from(origRow.cells);
    const clonedCells = Array.from(clonedRow.cells);
    let cIdx = 0;
    origCells.forEach((origCell, cellIdx) => {
      while (headOccupied[rIdx][cIdx]) cIdx++;
      const cs = Math.max(1, origCell.colSpan || 1);
      const rs = Math.max(1, origCell.rowSpan || 1);
      for (let r = rIdx; r < rIdx + rs; r++) {
        if (!headOccupied[r]) headOccupied[r] = [];
        for (let c = cIdx; c < cIdx + cs; c++) {
          headOccupied[r][c] = true;
        }
      }

      const clonedCell = clonedCells[cellIdx];
      if (clonedCell) {
        const cr = origCell.getBoundingClientRect();
        if (cr.height > 0) {
          clonedCell.style.height = `${(cr.height / rectScaleY).toFixed(2)}px`;
        }
      }
      cIdx += cs;
    });
  });

  clonedTbl.appendChild(clonedThead);
  tblWrap.appendChild(clonedTbl);
  return { tblWrap, colWidths, tblWidth };
}

export const PaginatedPaperPreview: React.FC<PaginatedPaperPreviewProps> = ({
  elementId,
  paperSize,
  orientation,
  marginType = 'narrow',
  marginMm,
  preserveColors = false,
  forceSinglePage = false,
  refreshKey,
  bare = false,
  children,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef<HTMLDivElement | null>(null);
  const cardBodySlotRefs = useRef<Array<HTMLDivElement | null>>([]);
  const isMeasuringRef = useRef<boolean>(false);
  const lastLayoutKeyRef = useRef<string>('');
  const [stageWidth, setStageWidth] = useState<number>(960);
  const [slices, setSlices] = useState<PageSliceSpec[]>([]);
  const [contentHeightPx, setContentHeightPx] = useState<number>(0);
  const [contentWidthPx, setContentWidthPx] = useState<number>(0);

  const resolvedMarginType: PageMarginType = marginType === 'normal' ? 'normal' : 'narrow';
  const marginSpec = getMarginSpec(resolvedMarginType);
  const effectiveMarginMm = marginMm ?? marginSpec.marginMm;
  const verticalMarginMm = forceSinglePage ? Math.min(effectiveMarginMm, 3.5) : Math.min(effectiveMarginMm, 5);
  const pageDims = getPageDimensions({ paperSize, orientation, margin: resolvedMarginType });

  const pageWidthPx = pageDims.widthPx;
  const pageHeightPx = pageDims.heightPx;
  const horizontalMarginPx = Math.round((effectiveMarginMm / 25.4) * 96);
  const verticalMarginPx = Math.round((verticalMarginMm / 25.4) * 96);
  const usableWidthPx = Math.max(340, pageWidthPx - horizontalMarginPx * 2);
  const sheetInnerHeightPx = Math.max(340, pageHeightPx - verticalMarginPx * 2);
  const usableHeightPx = Math.max(300, sheetInnerHeightPx - CONF_BAND_VISUAL_PX * 2);

  const effectiveContentWidthPx = Math.max(usableWidthPx, contentWidthPx || usableWidthPx);
  const scaleX =
    effectiveContentWidthPx > usableWidthPx + 2 ? usableWidthPx / effectiveContentWidthPx : 1;
  const scaleY =
    forceSinglePage && contentHeightPx > usableHeightPx + 2 ? usableHeightPx / contentHeightPx : 1;
  const contentScale = Math.min(1, scaleX, scaleY);

  // Measure outer stage width for crisp proportional Portrait vs Landscape scaling
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const updateWidth = () => {
      const w = stageEl.clientWidth;
      if (w > 0) setStageWidth(w);
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => updateWidth());
      ro.observe(stageEl);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  const recomputeSlices = useCallback(() => {
    const srcEl = sourceRef.current;
    if (!srcEl) return;

    isMeasuringRef.current = true;
    try {
      // Temporarily reset to base usableWidthPx so wide tables can both expand and shrink cleanly
      srcEl.style.boxSizing = 'border-box';
      srcEl.style.padding = '2px 5px 8px 3px';
      srcEl.style.width = `${usableWidthPx}px`;
      let raw = measureDomLayoutGeometry(srcEl);
      const measuredMaxTableRight = raw.tables.reduce((mx, t) => Math.max(mx, Math.ceil(t.right) + 5), 0);
      const maxRightNeeded = Math.max(Math.ceil(srcEl.scrollWidth), measuredMaxTableRight);
      let nextContentWidth = maxRightNeeded > usableWidthPx + 2 ? maxRightNeeded + 4 : usableWidthPx;
      if (nextContentWidth !== usableWidthPx) {
        srcEl.style.width = `${nextContentWidth}px`;
        raw = measureDomLayoutGeometry(srcEl);
        const postMaxRight = Math.max(
          Math.ceil(srcEl.scrollWidth),
          raw.tables.reduce((mx, t) => Math.max(mx, Math.ceil(t.right) + 5), 0)
        );
        if (postMaxRight > nextContentWidth) {
          nextContentWidth = postMaxRight + 2;
          srcEl.style.width = `${nextContentWidth}px`;
          raw = measureDomLayoutGeometry(srcEl);
        }
      }
      const nextContentScale = nextContentWidth > usableWidthPx + 2 ? usableWidthPx / nextContentWidth : 1;
      const nextEffectiveUsableHeight = Math.max(240, Math.floor((usableHeightPx - 36) / nextContentScale)); // bottom safety margin: last rows never clip

      const nextSlices = forceSinglePage
        ? [
            {
              pageIndex: 0,
              sliceStartPx: 0,
              sliceEndPx: raw.totalHeight,
              bodySliceHeightPx: raw.totalHeight,
              repeatDocHeader: false,
              activeTableAtStart: null,
              repeatedTopHeightPx: 0,
              headerGapPx: 0,
              tableBorders: [],
            },
          ]
        : computePageSlices(
            raw,
            nextEffectiveUsableHeight,
            1,
            1,
            nextContentWidth
          );

      const layoutKey = `${raw.totalHeight}|${nextContentWidth}|${nextSlices
        .map((s) => `${s.sliceStartPx}-${s.sliceEndPx}-${s.repeatedTopHeightPx}`)
        .join(',')}`;
      if (layoutKey !== lastLayoutKeyRef.current) {
        lastLayoutKeyRef.current = layoutKey;
        setContentHeightPx(raw.totalHeight);
        setContentWidthPx(nextContentWidth);
        setSlices(nextSlices);
      }
    } finally {
      isMeasuringRef.current = false;
    }
  }, [usableHeightPx, usableWidthPx, forceSinglePage]);

  const totalPages = Math.max(1, slices.length);
  const isMultiPage = totalPages > 1;

  // Recompute whenever content, orientation, paperSize, single/multi-page mount, or refreshKey changes
  useLayoutEffect(() => {
    let disposed = false;
    let rafId = 0;
    const schedule = () => {
      if (disposed || isMeasuringRef.current) return;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (!disposed) recomputeSlices();
      });
    };

    schedule();

    const srcEl = sourceRef.current;
    let ro: ResizeObserver | undefined;
    if (srcEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => schedule());
      ro.observe(srcEl);
    }

    if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
      (document as any).fonts.ready.then(() => schedule()).catch(() => {});
    }
    const settleTimer = window.setTimeout(() => schedule(), 150);

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      if (ro) ro.disconnect();
    };
  }, [recomputeSlices, paperSize, orientation, effectiveMarginMm, refreshKey, isMultiPage]);

  // Populate cloned page cards whenever multi-page slices update
  useLayoutEffect(() => {
    if (!isMultiPage) return;
    const srcEl = sourceRef.current;
    if (!srcEl) return;

    const sourceTables = Array.from(srcEl.querySelectorAll('table')) as HTMLTableElement[];
    const srcRect = srcEl.getBoundingClientRect();
    const rectScaleY =
      srcEl.offsetHeight > 0 && srcRect.height > 0 ? srcRect.height / srcEl.offsetHeight : 1;

    slices.forEach((slice, idx) => {
      const slot = cardBodySlotRefs.current[idx];
      if (!slot) return;
      slot.innerHTML = '';

      const isLastPage = idx === slices.length - 1;
      const scaleHost = document.createElement('div');
      scaleHost.className = 'paginated-scale-host';
      scaleHost.style.width = `${effectiveContentWidthPx}px`;
      scaleHost.style.position = 'relative';
      scaleHost.style.fontFamily = 'Arial, sans-serif';
      scaleHost.style.setProperty(
        '--paginated-print-zoom',
        contentScale < 0.999 ? contentScale.toFixed(4) : '1'
      );
      scaleHost.style.setProperty(
        '--paginated-print-min-h',
        `${Math.floor((sheetInnerHeightPx - 14) / contentScale)}px`
      );
      if (contentScale < 0.999) {
        scaleHost.style.transform = `scale(${contentScale})`;
        scaleHost.style.transformOrigin = 'top left';
      }

      const pageInner = document.createElement('div');
      pageInner.className = 'paginated-page-inner';
      pageInner.setAttribute('data-paginated-export-page', String(idx));
      pageInner.style.width = `${effectiveContentWidthPx}px`;
      pageInner.style.minHeight = `${Math.floor(sheetInnerHeightPx / contentScale)}px`;
      pageInner.style.display = 'flex';
      pageInner.style.flexDirection = 'column';
      pageInner.style.justifyContent = 'space-between';
      pageInner.style.position = 'relative';
      pageInner.style.background = '#ffffff';
      pageInner.style.fontFamily = 'Arial, sans-serif';
      pageInner.style.lineHeight = '1.45';

      const confFontSize = `${(11 / contentScale).toFixed(2)}px`;
      const confPadPx = `${(4 / contentScale).toFixed(2)}px`;

      const topConfBanner = document.createElement('div');
      topConfBanner.className = 'print-conf-banner';
      topConfBanner.setAttribute('data-conf-banner', 'true');
      topConfBanner.textContent = 'CONFIDENTIAL';
      topConfBanner.style.textAlign = 'center';
      topConfBanner.style.fontWeight = '700';
      topConfBanner.style.fontSize = confFontSize;
      topConfBanner.style.lineHeight = '1.1';
      topConfBanner.style.letterSpacing = '0.12em';
      topConfBanner.style.paddingBottom = confPadPx;
      topConfBanner.style.color = '#64748b';
      topConfBanner.style.userSelect = 'none';
      pageInner.appendChild(topConfBanner);

      const contentStack = document.createElement('div');
      contentStack.style.flex = '1 1 auto';
      contentStack.style.width = `${effectiveContentWidthPx}px`;

      let syncedTableMeta: { tableIndex: number; colWidths: number[]; tblWidth: number } | null = null;
      if (slice.activeTableAtStart) {
        const origTbl = sourceTables[slice.activeTableAtStart.tableIndex];
        const origThead = origTbl?.querySelector('thead');
        if (origTbl && origThead) {
          const built = buildSyncedRepeatedThead(origTbl, origThead, srcEl);
          contentStack.appendChild(built.tblWrap);
          syncedTableMeta = {
            tableIndex: slice.activeTableAtStart.tableIndex,
            colWidths: built.colWidths,
            tblWidth: built.tblWidth,
          };
        }
      }

      const bodyFrame = document.createElement('div');
      bodyFrame.style.width = `${effectiveContentWidthPx}px`;
      bodyFrame.style.height = isLastPage ? 'auto' : `${slice.bodySliceHeightPx}px`;
      bodyFrame.style.position = 'relative';
      bodyFrame.style.overflow = 'visible';

      const bodyViewport = document.createElement('div');
      bodyViewport.className = 'paginated-body-viewport';
      bodyViewport.style.width = `${effectiveContentWidthPx}px`;
      bodyViewport.style.height = isLastPage ? 'auto' : `${slice.bodySliceHeightPx}px`;
      bodyViewport.style.overflowX = 'visible';
      bodyViewport.style.overflowY = 'hidden';
      bodyViewport.style.position = 'relative';

      const bodyClone = srcEl.cloneNode(true) as HTMLElement;
      bodyClone.removeAttribute('id');
      bodyClone.style.width = `${effectiveContentWidthPx}px`;
      bodyClone.style.marginTop = '0px';
      bodyClone.style.pointerEvents = 'auto';

      const activeOrigTbl =
        syncedTableMeta !== null ? sourceTables[syncedTableMeta.tableIndex] || null : null;

      // Lock the cloned body table to the exact same colgroup + width + fixed layout as the repeated thead BEFORE pruning
      if (syncedTableMeta) {
        const cloneTables = Array.from(bodyClone.querySelectorAll('table')) as HTMLTableElement[];
        const targetBodyTbl = cloneTables[syncedTableMeta.tableIndex];
        if (targetBodyTbl) {
          const existingColgroup = targetBodyTbl.querySelector('colgroup');
          if (existingColgroup) existingColgroup.remove();
          const bodyColgroup = document.createElement('colgroup');
          for (let c = 0; c < syncedTableMeta.colWidths.length; c++) {
            const col = document.createElement('col');
            const wStr = `${((syncedTableMeta.colWidths[c] / Math.max(1, syncedTableMeta.tblWidth)) * 100).toFixed(4)}%`;
            col.style.width = wStr;
            bodyColgroup.appendChild(col);
          }
          targetBodyTbl.insertBefore(bodyColgroup, targetBodyTbl.firstChild);
          // Same exact px width as the repeated thead table (not 100%, which
          // resolves against a different containing block than the heading).
          targetBodyTbl.style.width = `${syncedTableMeta.tblWidth}px`;
          targetBodyTbl.style.minWidth = `${syncedTableMeta.tblWidth}px`;
          targetBodyTbl.style.maxWidth = `${syncedTableMeta.tblWidth}px`;
          targetBodyTbl.style.tableLayout = 'fixed';
          targetBodyTbl.style.borderCollapse = 'collapse';
        }
      }

      // Prune all DOM nodes completely above sliceStartPx (and below sliceEndPx on non-last pages)
      // so preceding tables can never accumulate height drift into PDF or Preview slices
      const { interactiveMap, anchorClone, origAnchorTopPx } = pruneClonedPageSlice(
        srcEl,
        bodyClone,
        srcRect.top,
        rectScaleY,
        slice.sliceStartPx,
        slice.sliceEndPx,
        isLastPage,
        activeOrigTbl
      );

      // Forward clicks on kept cloned interactive elements back to live React DOM
      interactiveMap.forEach((targetLive, cloneEl) => {
        cloneEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          targetLive.click();
        });
      });

      bodyViewport.appendChild(bodyClone);
      bodyFrame.appendChild(bodyViewport);

      // Draw crisp horizontal border closures outside overflowY:hidden so borders never clip or vanish at subpixel preview scales
      const closureThicknessPx = Math.max(2, Math.ceil(1.5 / contentScale));
      for (const tb of slice.tableBorders) {
        const w = Math.max(1, tb.rightPx - tb.leftPx);
        const coveredByRepeatedThead =
          Boolean(slice.activeTableAtStart) &&
          Math.abs(tb.leftPx - (slice.activeTableAtStart?.leftPx ?? 0)) <= 8;
        if (tb.closeTop && !coveredByRepeatedThead) {
          const topLine = document.createElement('div');
          topLine.setAttribute('data-pdf-border-line', 'true');
          topLine.style.position = 'absolute';
          topLine.style.left = `${tb.leftPx}px`;
          topLine.style.top = '0px';
          topLine.style.width = `${w}px`;
          topLine.style.height = `${closureThicknessPx}px`;
          topLine.style.backgroundColor = '#000000';
          topLine.style.zIndex = '20';
          topLine.style.pointerEvents = 'none';
          bodyFrame.appendChild(topLine);
        }
        if (tb.closeBottom) {
          const botLine = document.createElement('div');
          botLine.setAttribute('data-pdf-border-line', 'true');
          botLine.style.position = 'absolute';
          botLine.style.left = `${tb.leftPx}px`;
          botLine.style.bottom = '0px';
          botLine.style.width = `${w}px`;
          botLine.style.height = `${closureThicknessPx}px`;
          botLine.style.backgroundColor = '#000000';
          botLine.style.zIndex = '20';
          botLine.style.pointerEvents = 'none';
          bodyFrame.appendChild(botLine);
        }
      }

      contentStack.appendChild(bodyFrame);
      pageInner.appendChild(contentStack);

      const bottomConfBanner = document.createElement('div');
      bottomConfBanner.className = 'print-conf-banner';
      bottomConfBanner.setAttribute('data-conf-banner', 'true');
      bottomConfBanner.textContent = 'CONFIDENTIAL';
      bottomConfBanner.style.textAlign = 'center';
      bottomConfBanner.style.fontWeight = '700';
      bottomConfBanner.style.fontSize = confFontSize;
      bottomConfBanner.style.lineHeight = '1.1';
      bottomConfBanner.style.letterSpacing = '0.12em';
      bottomConfBanner.style.paddingTop = confPadPx;
      bottomConfBanner.style.color = '#64748b';
      bottomConfBanner.style.userSelect = 'none';
      pageInner.appendChild(bottomConfBanner);

      scaleHost.appendChild(pageInner);
      slot.appendChild(scaleHost);

      // Recalibrate vertical offset after live DOM insertion using the first kept visible anchor element
      if (anchorClone && anchorClone.isConnected) {
        const viewportRect = bodyViewport.getBoundingClientRect();
        const renderedScaleY =
          effectiveContentWidthPx > 0 && viewportRect.width > 0
            ? viewportRect.width / effectiveContentWidthPx
            : 1;
        const anchorRect = anchorClone.getBoundingClientRect();
        const currentOffsetPx = (anchorRect.top - viewportRect.top) / (renderedScaleY || 1);
        const desiredOffsetPx = Math.max(0, origAnchorTopPx - slice.sliceStartPx);
        const adjustMarginTop = desiredOffsetPx - currentOffsetPx;
        if (Number.isFinite(adjustMarginTop)) {
          bodyClone.style.marginTop = `${adjustMarginTop.toFixed(2)}px`;
        }
      } else if (slice.sliceStartPx === 0) {
        bodyClone.style.marginTop = '0px';
      }
    });
  }, [isMultiPage, slices, usableWidthPx, sheetInnerHeightPx, effectiveContentWidthPx, contentScale, refreshKey]);

  const availableStageWidth = Math.max(300, stageWidth - 28);
  const fitScale = Math.min(1, Math.max(0.32, availableStageWidth / pageWidthPx));
  const scaledPageWidth = Math.round(pageWidthPx * fitScale);

  const singlePageUnscaledMinHeight = Math.floor(sheetInnerHeightPx / contentScale);
  const singlePageScaledContentHeight = forceSinglePage
    ? sheetInnerHeightPx
    : Math.max(
        sheetInnerHeightPx,
        Math.ceil((contentHeightPx + (CONF_BAND_VISUAL_PX * 2) / contentScale) * contentScale)
      );
  const singlePageSheetHeight = forceSinglePage
    ? pageHeightPx
    : Math.max(pageHeightPx, singlePageScaledContentHeight + verticalMarginPx * 2);

  return (
    <div
      ref={stageRef}
      data-paginated-preview-for={elementId}
      data-paginated-content-width={effectiveContentWidthPx}
      data-paginated-usable-width={usableWidthPx}
      data-paginated-usable-height={usableHeightPx}
      data-paginated-vertical-margin-mm={verticalMarginMm}
      data-paginated-preserve-colors={preserveColors ? 'true' : 'false'}
      className={`${isMultiPage ? 'paginated-has-multipage ' : ''}paginated-preview-stage overflow-x-auto print:bg-white! print:border-none print:rounded-none print:p-0 print:overflow-visible ${bare ? '' : 'bg-slate-200/80 dark:bg-slate-950/75 border border-slate-300/80 dark:border-slate-800 rounded-2xl p-3 sm:p-5'}`}
    >
      <style>{`
        .paginated-preview-stage,
        .paginated-preview-stage *,
        .paginated-preview-doc,
        .paginated-preview-doc * {
          -webkit-text-size-adjust: 100% !important;
          text-size-adjust: 100% !important;
        }
        .paginated-preview-doc,
        .paginated-preview-doc * {
          font-family: Arial, sans-serif !important;
        }
        .paginated-preview-doc,
        .paginated-page-inner {
          line-height: 1.45;
        }
        .paginated-preview-doc .overflow-x-auto {
          overflow: visible !important;
        }
        @media print {
          .paginated-preview-stage {
            background: #ffffff !important;
            border: none !important;
            border-radius: 0 !important;
            padding: 0 !important;
            margin: 0 !important;
            overflow: visible !important;
          }
          .paginated-offscreen-source {
            display: none !important;
          }
          .paginated-print-pages-stack {
            display: block !important;
            gap: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            print-color-adjust: exact !important;
            -webkit-print-color-adjust: exact !important;
          }
          .paginated-print-page-item {
            display: block !important;
            width: 100% !important;
            height: auto !important;
            margin: 0 !important;
            padding: 0 !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .paginated-print-page-item[data-is-last-page="false"] {
            page-break-after: always !important;
            break-after: page !important;
          }
          .paginated-print-page-item[data-is-last-page="true"] {
            page-break-after: auto !important;
            break-after: auto !important;
          }
          .paginated-print-outer-fit {
            width: 100% !important;
            height: auto !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .paginated-print-sheet {
            transform: none !important;
            width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            padding: 0 !important;
            margin: 0 !important;
            border: none !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            overflow: visible !important;
            background: #ffffff !important;
            print-color-adjust: exact !important;
            -webkit-print-color-adjust: exact !important;
          }
          .paginated-print-slot {
            display: block !important;
            width: 100% !important;
            height: auto !important;
            overflow: visible !important;
          }
          .paginated-scale-host {
            transform: none !important;
            zoom: var(--paginated-print-zoom, 1) !important;
            margin: 0 auto !important;
          }
          .paginated-page-inner {
            min-height: var(--paginated-print-min-h, auto) !important;
          }
          .paginated-body-viewport {
            overflow-x: visible !important;
            overflow-y: hidden !important;
          }
          .paginated-print-page-item[data-is-last-page="true"] .paginated-body-viewport {
            height: auto !important;
            overflow-y: hidden !important;
          }
          .paginated-preview-doc table {
            table-layout: auto;
          }
          .paginated-preview-doc table.table-fixed,
          .paginated-preview-doc table[style*="table-layout: fixed"] {
            table-layout: fixed !important;
          }
        }
      `}</style>

      {/* Status pill showing active Page Count, Paper Size, Orientation & Margin */}
      <div className="flex items-center justify-center mb-3 print:hidden">
        <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/95 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 shadow-xs text-[11px] font-bold text-slate-700 dark:text-slate-200">
          <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          <span>
            {totalPages === 1 ? '1 Page Preview' : `${totalPages} Pages Preview`}
          </span>
          <span className="text-slate-400">•</span>
          <span className="uppercase">{pageDims.paperLabel} {orientation}</span>
          <span className="text-slate-400">•</span>
          <span>{marginSpec.label} Margin ({effectiveMarginMm}mm)</span>
        </div>
      </div>

      {/* Authoritative live source DOM:
          - If 1 page: rendered visibly inside the scaled Page 1 sheet.
          - If 2+ pages: kept in offscreen clipHost at exact unscaled usableWidthPx for 1:1 preview slicing & PDF capture. */}
      {!isMultiPage ? (
        <div className="flex flex-col items-center print:block">
          <div
            style={{
              width: `${scaledPageWidth}px`,
              height: `${Math.round(singlePageSheetHeight * fitScale)}px`,
            }}
            className="paginated-print-outer-fit relative"
          >
            <div
              className="paginated-print-sheet bg-white text-black border border-slate-300 rounded-xl shadow-2xl origin-top-left"
              style={{
                width: `${pageWidthPx}px`,
                minHeight: `${pageHeightPx}px`,
                padding: `${verticalMarginPx}px ${horizontalMarginPx}px`,
                boxSizing: 'border-box',
                transform: fitScale < 0.999 ? `scale(${fitScale})` : undefined,
              }}
            >
              <div
                style={{
                  width: `${usableWidthPx}px`,
                  display: 'flex',
                  justifyContent: 'center',
                }}
                className="paginated-print-slot"
              >
                <div
                  style={{
                    width: `${Math.min(usableWidthPx, Math.round(effectiveContentWidthPx * contentScale))}px`,
                    height: forceSinglePage ? `${singlePageScaledContentHeight}px` : undefined,
                    overflowX: 'visible',
                    overflowY: forceSinglePage ? 'hidden' : 'visible',
                  }}
                  className="print:w-auto! print:h-auto! print:overflow-visible!"
                >
                  <div
                    data-paginated-export-page="0"
                    style={{
                      width: `${effectiveContentWidthPx}px`,
                      minHeight: `${singlePageUnscaledMinHeight}px`,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      transform: contentScale < 0.999 ? `scale(${contentScale})` : undefined,
                      transformOrigin: 'top left',
                      backgroundColor: '#ffffff',
                      '--paginated-print-zoom': contentScale < 0.999 ? contentScale.toFixed(4) : '1',
                      '--paginated-print-min-h': `${Math.floor((sheetInnerHeightPx - 14) / contentScale)}px`,
                    } as React.CSSProperties}
                    className="paginated-scale-host paginated-page-inner"
                  >
                    <div
                      data-conf-banner="true"
                      className="print-conf-banner text-center font-bold uppercase tracking-[0.12em] select-none"
                      style={{
                        fontSize: `${(10.5 / contentScale).toFixed(2)}px`,
                        lineHeight: 1.1,
                        paddingBottom: `${(3 / contentScale).toFixed(2)}px`,
                        color: '#64748b',
                      }}
                    >
                      CONFIDENTIAL
                    </div>
                    <div className="flex-1">
                      <div
                        ref={sourceRef}
                        id={elementId}
                        data-pdf-preserve-colors={preserveColors ? 'true' : undefined}
                        className="paginated-preview-doc bg-white text-black print:w-full!"
                        style={{
                          width: `${effectiveContentWidthPx}px`,
                          boxSizing: 'border-box',
                          padding: '2px 5px 8px 3px',
                          fontFamily: 'Arial, sans-serif',
                          lineHeight: 1.45,
                        }}
                      >
                        {children}
                      </div>
                    </div>
                    <div
                      data-conf-banner="true"
                      className="print-conf-banner text-center font-bold uppercase tracking-[0.12em] select-none"
                      style={{
                        fontSize: `${(10.5 / contentScale).toFixed(2)}px`,
                        lineHeight: 1.1,
                        paddingTop: `${(3 / contentScale).toFixed(2)}px`,
                        color: '#64748b',
                      }}
                    >
                      CONFIDENTIAL
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Hidden unscaled source (used strictly by ResizeObserver & preview slicing; never printed) */}
          <div
            className="paginated-offscreen-source print:hidden"
            style={{
              position: 'fixed',
              left: 0,
              top: 0,
              width: 0,
              height: 0,
              overflow: 'hidden',
              pointerEvents: 'none',
              zIndex: -999,
            }}
          >
            <div
              ref={sourceRef}
              id={elementId}
              data-pdf-preserve-colors={preserveColors ? 'true' : undefined}
              className="paginated-preview-doc bg-white text-black print:w-full!"
              style={{
                width: `${effectiveContentWidthPx}px`,
                boxSizing: 'border-box',
                padding: '2px 5px 8px 3px',
                fontFamily: 'Arial, sans-serif',
                lineHeight: 1.45,
              }}
            >
              {children}
            </div>
          </div>

          {/* Visible Multi-Page Paper Stack (used 1:1 by both screen preview and native browser print) */}
          <div className="paginated-print-pages-stack flex flex-col items-center gap-5">
            {slices.map((slice, idx) => (
              <div
                key={slice.pageIndex}
                data-is-last-page={idx === totalPages - 1 ? 'true' : 'false'}
                className="paginated-print-page-item flex flex-col items-center gap-1.5"
              >
                <div className="print:hidden text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 bg-white/80 dark:bg-slate-800/90 px-3 py-0.5 rounded-full border border-slate-300 dark:border-slate-700 shadow-2xs">
                  Page {idx + 1} of {totalPages}
                </div>
                <div
                  style={{
                    width: `${scaledPageWidth}px`,
                    height: `${Math.round(pageHeightPx * fitScale)}px`,
                  }}
                  className="paginated-print-outer-fit relative"
                >
                  <div
                    className="paginated-print-sheet bg-white text-black border border-slate-300 rounded-xl shadow-2xl origin-top-left overflow-hidden relative"
                    style={{
                      width: `${pageWidthPx}px`,
                      height: `${pageHeightPx}px`,
                      padding: `${verticalMarginPx}px ${horizontalMarginPx}px`,
                      boxSizing: 'border-box',
                      transform: fitScale < 0.999 ? `scale(${fitScale})` : undefined,
                    }}
                  >
                    <div
                      ref={(el) => {
                        cardBodySlotRefs.current[idx] = el;
                      }}
                      className="paginated-preview-doc paginated-print-slot"
                      style={{
                        width: `${usableWidthPx}px`,
                        height: `${sheetInnerHeightPx}px`,
                        overflowX: 'visible',
                        overflowY: 'hidden',
                        fontFamily: 'Arial, sans-serif',
                      }}
                    />
                    <div
                      className="print:hidden absolute bottom-1 right-4 text-[9px] font-semibold text-slate-400 select-none"
                      style={{ fontFamily: 'Arial, sans-serif' }}
                    >
                      Page {idx + 1} / {totalPages}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
