import type { BookGenre } from '../types/book';

export type EditorialPlateMotif =
  | 'ship'
  | 'celestial'
  | 'gothic'
  | 'detective'
  | 'classical'
  | 'botanical'
  | 'castle'
  | 'folio';

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

const GENRE_MOTIF_ROTATION: Record<BookGenre, readonly EditorialPlateMotif[]> = {
  Adventure: ['ship', 'castle', 'folio', 'celestial'],
  'Sci-Fi': ['celestial', 'folio', 'ship', 'classical'],
  Horror: ['gothic', 'folio', 'castle', 'detective'],
  Mystery: ['detective', 'gothic', 'folio', 'classical'],
  Classics: ['classical', 'ship', 'folio', 'botanical'],
  History: ['classical', 'ship', 'castle', 'folio'],
  Philosophy: ['folio', 'classical', 'celestial', 'botanical'],
  Romance: ['botanical', 'folio', 'classical', 'gothic'],
  Fantasy: ['castle', 'celestial', 'ship', 'botanical'],
  Fiction: ['folio', 'botanical', 'detective', 'classical'],
  Nonfiction: ['folio', 'classical', 'botanical', 'celestial'],
};

function selectMotif(
  genre: BookGenre,
  plateIndex: number,
  contextHint?: string
): EditorialPlateMotif {
  const hint = (contextHint ?? '').toLowerCase();
  if (plateIndex > 0) {
    if (/\b(?:sea|ocean|ship|whale|voyage|island|sail|harbour|harbor)\b/.test(hint)) return 'ship';
    if (/\b(?:star|moon|planet|time|sky|cosmos|mars|solar|light|machine)\b/.test(hint)) return 'celestial';
    if (/\b(?:castle|ghost|crypt|blood|grave|midnight|shadow|vampire|horror|tomb)\b/.test(hint)) return 'gothic';
    if (/\b(?:murder|clue|london|letter|secret|crime|detective|inspector|street)\b/.test(hint)) return 'detective';
    if (/\b(?:rome|greece|empire|king|war|senate|temple|odysseus|iliad|troy)\b/.test(hint)) return 'classical';
    if (/\b(?:garden|love|marriage|spring|heart|flower|estate|lady)\b/.test(hint)) return 'botanical';
    if (/\b(?:mountain|forest|magic|realm|dragon|tower|kingdom|quest)\b/.test(hint)) return 'castle';
  }
  const rotation = GENRE_MOTIF_ROTATION[genre] ?? GENRE_MOTIF_ROTATION.Classics;
  return rotation[plateIndex % rotation.length] ?? 'folio';
}

function renderSkyHatching(): string {
  const lines: string[] = [];
  for (let y = 135; y <= 345; y += 11) {
    const pad = Math.abs(y - 240) * 0.28;
    lines.push(
      `<line x1="${Math.round(125 + pad)}" y1="${y}" x2="${Math.round(515 - pad)}" y2="${y}" stroke="#1F1B17" stroke-width="0.6" stroke-opacity="0.24" stroke-dasharray="14 6 4 6"/>`
    );
  }
  return lines.join('');
}

function renderMotifArt(motif: EditorialPlateMotif): string {
  switch (motif) {
    case 'ship':
      return `
        ${renderSkyHatching()}
        <circle cx="448" cy="215" r="34" fill="none" stroke="#1F1B17" stroke-width="1.5"/>
        <circle cx="448" cy="215" r="46" fill="none" stroke="#1F1B17" stroke-width="0.7" stroke-dasharray="3 5"/>
        <path d="M210 465 L430 465 L402 520 L238 520 Z" fill="#1F1B17" fill-opacity="0.08" stroke="#1F1B17" stroke-width="2.2"/>
        <path d="M180 458 L210 465 L430 465 L455 448 L435 478 L205 478 Z" fill="#1F1B17" fill-opacity="0.18" stroke="#1F1B17" stroke-width="1.6"/>
        <line x1="318" y1="210" x2="318" y2="465" stroke="#1F1B17" stroke-width="2.4"/>
        <line x1="252" y1="255" x2="252" y2="465" stroke="#1F1B17" stroke-width="1.8"/>
        <line x1="382" y1="268" x2="382" y2="465" stroke="#1F1B17" stroke-width="1.8"/>
        <path d="M318 225 C282 260 280 320 318 350 C355 320 356 260 318 225 Z" fill="#1F1B17" fill-opacity="0.07" stroke="#1F1B17" stroke-width="1.7"/>
        <path d="M318 358 C275 385 275 426 318 446 C362 426 362 385 318 358 Z" fill="#1F1B17" fill-opacity="0.09" stroke="#1F1B17" stroke-width="1.7"/>
        <path d="M252 272 C226 300 226 355 252 382 C276 355 276 300 252 272 Z" fill="#1F1B17" fill-opacity="0.06" stroke="#1F1B17" stroke-width="1.5"/>
        <path d="M382 282 C360 312 360 364 382 390 C404 364 404 312 382 282 Z" fill="#1F1B17" fill-opacity="0.06" stroke="#1F1B17" stroke-width="1.5"/>
        <path d="M430 456 L478 395 L382 388" fill="none" stroke="#1F1B17" stroke-width="1.3"/>
        <path d="M125 535 Q175 516 225 535 T325 535 T425 535 T515 535" fill="none" stroke="#1F1B17" stroke-width="2"/>
        <path d="M140 554 Q190 537 240 554 T340 554 T440 554 T500 554" fill="none" stroke="#1F1B17" stroke-width="1.4" stroke-opacity="0.75"/>
        <path d="M165 572 Q215 558 265 572 T365 572 T475 572" fill="none" stroke="#1F1B17" stroke-width="1" stroke-opacity="0.55"/>
      `;

    case 'celestial':
      return `
        <circle cx="320" cy="390" r="170" fill="none" stroke="#1F1B17" stroke-width="1.2" stroke-dasharray="4 6"/>
        <circle cx="320" cy="390" r="136" fill="none" stroke="#1F1B17" stroke-width="2"/>
        <circle cx="320" cy="390" r="126" fill="none" stroke="#1F1B17" stroke-width="0.9"/>
        <ellipse cx="320" cy="390" rx="164" ry="52" transform="rotate(-24 320 390)" fill="none" stroke="#1F1B17" stroke-width="1.8"/>
        <ellipse cx="320" cy="390" rx="164" ry="52" transform="rotate(24 320 390)" fill="none" stroke="#1F1B17" stroke-width="1.4" stroke-opacity="0.8"/>
        <circle cx="320" cy="390" r="54" fill="#1F1B17" fill-opacity="0.08" stroke="#1F1B17" stroke-width="2"/>
        <path d="M276 368 Q320 388 364 368 M268 395 Q320 416 372 395 M282 420 Q320 436 358 420" fill="none" stroke="#1F1B17" stroke-width="1.1"/>
        <path d="M320 205 L320 575 M135 390 L505 390" stroke="#1F1B17" stroke-width="0.9" stroke-opacity="0.45"/>
        <circle cx="204" cy="245" r="12" fill="none" stroke="#1F1B17" stroke-width="1.5"/>
        <path d="M432 225 L437 240 L452 245 L437 250 L432 265 L427 250 L412 245 L427 240 Z" fill="#1F1B17" fill-opacity="0.7"/>
        <path d="M196 520 L199 529 L208 532 L199 535 L196 544 L193 535 L184 532 L193 529 Z" fill="#1F1B17" fill-opacity="0.65"/>
        <line x1="275" y1="590" x2="365" y2="590" stroke="#1F1B17" stroke-width="2.2"/>
        <path d="M295 590 L306 546 L334 546 L345 590" fill="none" stroke="#1F1B17" stroke-width="1.7"/>
      `;

    case 'gothic':
      return `
        ${renderSkyHatching()}
        <circle cx="422" cy="222" r="42" fill="#1F1B17" fill-opacity="0.06" stroke="#1F1B17" stroke-width="1.8"/>
        <path d="M200 580 L200 320 C200 220 320 165 320 165 C320 165 440 220 440 320 L440 580 Z" fill="none" stroke="#1F1B17" stroke-width="2.2"/>
        <path d="M220 580 L220 330 C220 245 320 192 320 192 C320 192 420 245 420 330 L420 580" fill="none" stroke="#1F1B17" stroke-width="1.2"/>
        <path d="M270 580 L270 390 C270 338 320 310 320 310 C320 310 370 338 370 390 L370 580" fill="#1F1B17" fill-opacity="0.08" stroke="#1F1B17" stroke-width="1.8"/>
        <circle cx="320" cy="262" r="28" fill="none" stroke="#1F1B17" stroke-width="1.6"/>
        <path d="M320 234 L320 290 M292 262 L348 262 M300 242 L340 282 M340 242 L300 282" stroke="#1F1B17" stroke-width="1"/>
        <path d="M165 580 L175 430 L185 580 M455 580 L465 420 L475 580" fill="#1F1B17" fill-opacity="0.16" stroke="#1F1B17" stroke-width="1.4"/>
        <line x1="135" y1="580" x2="505" y2="580" stroke="#1F1B17" stroke-width="2.4"/>
      `;

    case 'detective':
      return `
        <circle cx="320" cy="385" r="165" fill="none" stroke="#1F1B17" stroke-width="1.4"/>
        <circle cx="320" cy="385" r="154" fill="none" stroke="#1F1B17" stroke-width="0.9"/>
        <path d="M270 570 L370 570 M320 570 L320 315" stroke="#1F1B17" stroke-width="2.4"/>
        <path d="M294 315 L346 315 L358 245 L282 245 Z" fill="#1F1B17" fill-opacity="0.09" stroke="#1F1B17" stroke-width="2"/>
        <path d="M274 245 L366 245 L340 214 L300 214 Z" fill="#1F1B17" fill-opacity="0.16" stroke="#1F1B17" stroke-width="1.8"/>
        <circle cx="320" cy="204" r="10" fill="none" stroke="#1F1B17" stroke-width="1.6"/>
        <path d="M320 258 L312 288 L328 288 Z" fill="#1F1B17" fill-opacity="0.45"/>
        <circle cx="320" cy="278" r="56" fill="none" stroke="#1F1B17" stroke-width="0.9" stroke-dasharray="3 5"/>
        <circle cx="395" cy="430" r="48" fill="#1F1B17" fill-opacity="0.05" stroke="#1F1B17" stroke-width="2.2"/>
        <circle cx="395" cy="430" r="38" fill="none" stroke="#1F1B17" stroke-width="1"/>
        <line x1="429" y1="464" x2="482" y2="517" stroke="#1F1B17" stroke-width="5" stroke-linecap="round"/>
        <path d="M165 480 Q215 462 265 480 T365 480" fill="none" stroke="#1F1B17" stroke-width="1.1" stroke-opacity="0.5"/>
      `;

    case 'classical':
      return `
        ${renderSkyHatching()}
        <path d="M150 285 L320 198 L490 285 Z" fill="#1F1B17" fill-opacity="0.08" stroke="#1F1B17" stroke-width="2.2"/>
        <path d="M188 275 L320 212 L452 275 Z" fill="none" stroke="#1F1B17" stroke-width="1.2"/>
        <rect x="164" y="285" width="312" height="22" fill="#1F1B17" fill-opacity="0.09" stroke="#1F1B17" stroke-width="1.8"/>
        ${[192, 268, 344, 420]
          .map(
            (x) => `
          <rect x="${x}" y="307" width="28" height="218" fill="#1F1B17" fill-opacity="0.05" stroke="#1F1B17" stroke-width="1.8"/>
          <line x1="${x + 9}" y1="312" x2="${x + 9}" y2="520" stroke="#1F1B17" stroke-width="0.9" stroke-opacity="0.65"/>
          <line x1="${x + 19}" y1="312" x2="${x + 19}" y2="520" stroke="#1F1B17" stroke-width="0.9" stroke-opacity="0.65"/>
        `
          )
          .join('')}
        <rect x="150" y="525" width="340" height="16" fill="#1F1B17" fill-opacity="0.1" stroke="#1F1B17" stroke-width="1.8"/>
        <rect x="134" y="541" width="372" height="18" fill="#1F1B17" fill-opacity="0.14" stroke="#1F1B17" stroke-width="2"/>
      `;

    case 'botanical':
      return `
        <ellipse cx="320" cy="390" rx="146" ry="188" fill="none" stroke="#1F1B17" stroke-width="2"/>
        <ellipse cx="320" cy="390" rx="134" ry="176" fill="none" stroke="#1F1B17" stroke-width="0.9"/>
        <path d="M320 545 C318 475 326 410 320 335" fill="none" stroke="#1F1B17" stroke-width="2.2"/>
        <path d="M320 468 C265 450 232 415 242 385 C272 396 300 426 320 468 Z" fill="#1F1B17" fill-opacity="0.1" stroke="#1F1B17" stroke-width="1.6"/>
        <path d="M320 432 C376 418 408 380 398 350 C368 362 340 392 320 432 Z" fill="#1F1B17" fill-opacity="0.1" stroke="#1F1B17" stroke-width="1.6"/>
        <path d="M320 335 C272 325 256 268 292 246 C318 232 332 252 320 278 C332 248 362 238 378 266 C392 296 364 335 320 335 Z" fill="#1F1B17" fill-opacity="0.12" stroke="#1F1B17" stroke-width="1.9"/>
        <path d="M294 286 C308 308 334 308 348 286 C334 270 308 270 294 286 Z" fill="none" stroke="#1F1B17" stroke-width="1.3"/>
        <path d="M275 510 C295 524 345 524 365 510" fill="none" stroke="#1F1B17" stroke-width="1.3"/>
      `;

    case 'castle':
      return `
        ${renderSkyHatching()}
        <path d="M130 565 L230 390 L295 470 L375 340 L455 460 L510 410 L510 565 Z" fill="#1F1B17" fill-opacity="0.06" stroke="#1F1B17" stroke-width="1.6"/>
        <rect x="276" y="255" width="88" height="150" fill="#1F1B17" fill-opacity="0.08" stroke="#1F1B17" stroke-width="2"/>
        <polygon points="266,255 320,175 374,255" fill="#1F1B17" fill-opacity="0.15" stroke="#1F1B17" stroke-width="2"/>
        <rect x="232" y="305" width="44" height="125" fill="#1F1B17" fill-opacity="0.07" stroke="#1F1B17" stroke-width="1.7"/>
        <polygon points="224,305 254,242 284,305" fill="#1F1B17" fill-opacity="0.14" stroke="#1F1B17" stroke-width="1.7"/>
        <rect x="364" y="305" width="44" height="125" fill="#1F1B17" fill-opacity="0.07" stroke="#1F1B17" stroke-width="1.7"/>
        <polygon points="356,305 386,242 416,305" fill="#1F1B17" fill-opacity="0.14" stroke="#1F1B17" stroke-width="1.7"/>
        <path d="M304 405 L304 360 C304 344 336 344 336 360 L336 405 Z" fill="#1F1B17" fill-opacity="0.25" stroke="#1F1B17" stroke-width="1.4"/>
        <circle cx="445" cy="212" r="24" fill="none" stroke="#1F1B17" stroke-width="1.5"/>
        <line x1="130" y1="565" x2="510" y2="565" stroke="#1F1B17" stroke-width="2.2"/>
      `;

    case 'folio':
    default:
      return `
        <ellipse cx="320" cy="400" rx="158" ry="184" fill="none" stroke="#1F1B17" stroke-width="1.4" stroke-dasharray="3 4"/>
        <path d="M175 495 L320 468 L465 495 L465 315 L320 292 L175 315 Z" fill="#1F1B17" fill-opacity="0.06" stroke="#1F1B17" stroke-width="2"/>
        <line x1="320" y1="292" x2="320" y2="495" stroke="#1F1B17" stroke-width="1.8"/>
        <path d="M198 345 L298 333 M198 372 L298 360 M198 399 L298 387 M198 426 L298 414 M198 453 L280 443" stroke="#1F1B17" stroke-width="1.2" stroke-opacity="0.7"/>
        <path d="M342 333 L442 345 M342 360 L442 372 M342 387 L442 399 M342 414 L442 426 M342 443 L418 453" stroke="#1F1B17" stroke-width="1.2" stroke-opacity="0.7"/>
        <path d="M362 430 C395 352 452 252 496 204 C480 262 436 346 376 436 Z" fill="#1F1B17" fill-opacity="0.14" stroke="#1F1B17" stroke-width="1.8"/>
        <path d="M242 542 L398 542 M272 528 L368 528" stroke="#1F1B17" stroke-width="1.8"/>
      `;
  }
}

export function createEditorialPlateDataUrl(options: {
  genre: BookGenre;
  plateIndex: number;
  contextHint?: string;
}): string {
  const motif = selectMotif(options.genre, options.plateIndex, options.contextHint);
  const roman = ROMAN_NUMERALS[options.plateIndex % ROMAN_NUMERALS.length] ?? String(options.plateIndex + 1);

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800" viewBox="0 0 640 800">
  <rect x="24" y="24" width="592" height="752" fill="none" stroke="#1F1B17" stroke-width="2.2"/>
  <rect x="38" y="38" width="564" height="724" fill="none" stroke="#1F1B17" stroke-width="1"/>
  <path d="M38 78 L78 38 M562 38 L602 78 M38 722 L78 762 M562 762 L602 722" stroke="#1F1B17" stroke-width="1.2"/>
  <text x="320" y="92" text-anchor="middle" font-family="Georgia, serif" font-size="18" letter-spacing="5" fill="#1F1B17">PLATE ${roman}</text>
  <line x1="190" y1="108" x2="450" y2="108" stroke="#1F1B17" stroke-width="1"/>
  ${renderMotifArt(motif)}
  <line x1="160" y1="670" x2="480" y2="670" stroke="#1F1B17" stroke-width="1"/>
  <polygon points="320,663 327,670 320,677 313,670" fill="#1F1B17"/>
</svg>`.trim();

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
