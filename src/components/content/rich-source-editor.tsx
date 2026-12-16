"use client";

import { joinRichSource, sourceHasRichTable, splitRichSource, type RichSourcePart, type RichTableRow } from "@/lib/content/rich-table";
import styles from "@/components/content/rich-content.module.css";

type AriaProps = {
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "aria-required"?: true;
};

/** Textarea for ordinary text, and a cell grid when the value contains an eps-table. */
export function RichSourceEditor({
  id,
  value,
  onChange,
  rows = 4,
  className,
  testId,
  maxLength,
  readOnly = false,
  brokenLabel = "This table could not be displayed. It was left unchanged.",
  headingLabel = "Heading row",
  aria,
}: {
  id?: string;
  value: string;
  onChange?: (value: string) => void;
  rows?: number;
  className?: string;
  testId?: string;
  maxLength?: number;
  readOnly?: boolean;
  brokenLabel?: string;
  headingLabel?: string;
  aria?: AriaProps;
}) {
  if (!sourceHasRichTable(value)) {
    return (
      <textarea
        id={id}
        className={className}
        rows={rows}
        maxLength={maxLength}
        readOnly={readOnly}
        value={value}
        data-testid={testId}
        onChange={(event) => onChange?.(event.currentTarget.value)}
        {...aria}
      />
    );
  }

  const parts = splitRichSource(value);
  const commit = (next: RichSourcePart[]) => {
    const joined = joinRichSource(next);
    if (maxLength != null && joined.length > maxLength) return;
    onChange?.(joined);
  };
  const update = (index: number, part: RichSourcePart) => {
    commit(parts.map((entry, entryIndex) => (entryIndex === index ? part : entry)));
  };

  return (
    <div id={id} className={styles.tableEditor} data-testid={testId} {...aria}>
      {parts.map((part, index) => {
        if (part.type === "text") {
          return (
            <textarea
              key={index}
              className={className}
              rows={Math.min(8, Math.max(2, part.text.split("\n").length))}
              readOnly={readOnly}
              value={part.text}
              onChange={(event) => update(index, { type: "text", text: event.currentTarget.value })}
            />
          );
        }
        if (part.type === "broken") {
          return (
            <p key={index} className={styles.tableWarning} role="status" data-testid="rich-table-broken">
              {brokenLabel}
            </p>
          );
        }
        return (
          <EditableTable
            key={index}
            rows={part.rows}
            readOnly={readOnly}
            headingLabel={headingLabel}
            onChange={(rows) => update(index, { type: "table", rows })}
          />
        );
      })}
    </div>
  );
}

function EditableTable({
  rows,
  readOnly,
  headingLabel,
  onChange,
}: {
  rows: RichTableRow[];
  readOnly: boolean;
  headingLabel: string;
  onChange: (rows: RichTableRow[]) => void;
}) {
  const setCell = (rowIndex: number, cellIndex: number, text: string) => {
    onChange(rows.map((row, index) => index === rowIndex
      ? { ...row, cells: row.cells.map((cell, current) => current === cellIndex ? { ...cell, text } : cell) }
      : row));
  };
  const setHeading = (rowIndex: number, heading: boolean) => {
    onChange(rows.map((row, index) => index === rowIndex ? { ...row, heading } : row));
  };
  return (
    <div data-testid="rich-table-editor">
      <table>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.cells.map((cell, cellIndex) => {
                const Cell = row.heading ? "th" : "td";
                return (
                  <Cell key={cellIndex} colSpan={cell.columns} rowSpan={cell.rows}>
                    <input
                      type="text"
                      value={cell.text}
                      readOnly={readOnly}
                      aria-label={`Row ${rowIndex + 1} column ${cellIndex + 1}`}
                      data-testid={`rich-table-cell-${rowIndex}-${cellIndex}`}
                      onChange={(event) => setCell(rowIndex, cellIndex, event.currentTarget.value)}
                    />
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {readOnly ? null : (
        <label className={styles.tableEditorHead}>
          <input
            type="checkbox"
            checked={rows[0]?.heading ?? false}
            onChange={(event) => setHeading(0, event.currentTarget.checked)}
          />
          <span>{headingLabel}</span>
        </label>
      )}
    </div>
  );
}
