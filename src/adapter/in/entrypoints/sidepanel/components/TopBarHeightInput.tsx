import { useState } from 'react';
import { TopBarHeight } from '../../../../../domain/top-bar-height';

interface TopBarHeightInputProps {
  value: TopBarHeight;
  /** Every typed or stepped value that is a valid height other than the current one. */
  onChange: (height: TopBarHeight) => void;
}

export default function TopBarHeightInput({ value, onChange }: TopBarHeightInputProps) {
  // The input's text while it is not a valid height; null shows the current value.
  const [draft, setDraft] = useState<string | null>(null);
  // A height that changes (another rule, another window's save) replaces the draft. Render-time
  // state adjustment.
  const pixels = value.toPixels();
  const [previousPixels, setPreviousPixels] = useState(pixels);
  if (pixels !== previousPixels) {
    setPreviousPixels(pixels);
    setDraft(null);
  }

  // A valid height commits at once. Anything the domain refuses (an empty input, whose
  // valueAsNumber is NaN, or a value outside the range) is not corrected and not saved: it only
  // stays as typed while the field is focused.
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const height = TopBarHeight.fromPixels(e.target.valueAsNumber);
    if (!height) {
      setDraft(e.target.value);
      return;
    }
    setDraft(null);
    if (!height.equals(value)) onChange(height);
  };

  // Leaving the field drops the draft: the current value is shown again. The window losing focus
  // is not leaving the field, which is then still the document's active element.
  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    if (document.activeElement === e.currentTarget) return;
    setDraft(null);
  };

  return (
    <input
      type="number"
      aria-label="Top bar height"
      min={TopBarHeight.MIN.toPixels()}
      max={TopBarHeight.MAX.toPixels()}
      // A string, not a number: React compares a number input's numeric value loosely, so a
      // spelling such as "04" would stay on screen.
      value={draft ?? String(pixels)}
      onChange={handleChange}
      onBlur={handleBlur}
      className="outlined-control h-8 w-16 rounded-md border border-border bg-transparent px-2 text-sm"
    />
  );
}
