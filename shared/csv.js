// Minimal RFC 4180 CSV reader/writer shared by the browser and the server.
// MagicQ accepts either ',' or ';' as the delimiter and uses whichever appears first.

/** Pick the delimiter the way MagicQ does: the first ',' or ';' outside quotes. */
export function detectDelimiter(text) {
  let inQuotes = false;
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === ',' || ch === ';')) return ch;
  }
  return ',';
}

/** Parse CSV text into an array of rows (arrays of strings). Blank lines are dropped. */
export function parseCSV(text, delimiter = detectDelimiter(text)) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  const endField = () => { row.push(field); field = ''; };
  const endRow = () => {
    endField();
    if (row.some((f) => f.trim() !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delimiter) endField();
    else if (ch === '\n') endRow();
    else if (ch === '\r') { if (text[i + 1] === '\n') i++; endRow(); }
    else field += ch;
  }
  if (field !== '' || row.length) endRow();
  return rows;
}

function quote(value, delimiter) {
  const s = value == null ? '' : String(value);
  return /["\r\n]/.test(s) || s.includes(delimiter) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Serialise rows to CSV with CRLF line endings (what Excel and MagicQ expect). */
export function toCSV(rows, delimiter = ',') {
  return rows.map((r) => r.map((v) => quote(v, delimiter)).join(delimiter)).join('\r\n') + '\r\n';
}
