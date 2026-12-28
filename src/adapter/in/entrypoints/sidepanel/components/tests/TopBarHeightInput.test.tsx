import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopBarHeight } from '../../../../../../domain/top-bar-height';
import TopBarHeightInput from '../TopBarHeightInput';

beforeEach(() => {
  vi.spyOn(console, 'error');
  vi.spyOn(console, 'warn');
});
afterEach(() => {
  cleanup();
  expect(vi.mocked(console.error).mock.calls).toEqual([]);
  expect(vi.mocked(console.warn).mock.calls).toEqual([]);
  vi.restoreAllMocks();
});

const height = (pixels: number) => TopBarHeight.fromPixels(pixels)!;

// The input under a parent that echoes every change back as the new value, as App does through
// its settings state. `change` is a change that comes from outside the input.
function renderInput(initial = 4) {
  const onChange = vi.fn<(height: TopBarHeight) => void>();
  let change: (pixels: number) => void = () => {};
  function Parent() {
    const [value, setValue] = useState(() => height(initial));
    change = (pixels) => setValue(height(pixels));
    return (
      <>
        <TopBarHeightInput
          value={value}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
        <button type="button">elsewhere</button>
      </>
    );
  }
  render(<Parent />);
  return {
    input: screen.getByLabelText('Top bar height') as HTMLInputElement,
    saved: () => onChange.mock.calls.map(([value]) => value.toPixels()),
    change: (pixels: number) => act(() => change(pixels)),
  };
}

describe('TopBarHeightInput', () => {
  it('can be emptied and retyped', async () => {
    const user = userEvent.setup();
    const { input, saved } = renderInput();

    await user.click(input);
    await user.keyboard('{Backspace}');
    expect(input.value).toBe('');
    expect(saved()).toEqual([]);

    await user.keyboard('20');
    expect(input.value).toBe('20');
    expect(saved()).toEqual([2, 20]);
  });

  it('shows the last valid height again when left empty', async () => {
    const user = userEvent.setup();
    const { input, saved } = renderInput();

    await user.clear(input);
    await user.tab();

    expect(input.value).toBe('4');
    expect(saved()).toEqual([]);
  });

  it('shows the last valid height again when left out of range', async () => {
    const user = userEvent.setup();
    const { input, saved } = renderInput();

    await user.clear(input);
    await user.keyboard('99');
    expect(input.value).toBe('99');
    await user.tab();

    expect(input.value).toBe('9');
    expect(saved()).toEqual([9]);
  });

  it('does not save a fraction', () => {
    const { input, saved } = renderInput();

    fireEvent.change(input, { target: { value: '1.5' } });

    expect(input.value).toBe('1.5');
    expect(saved()).toEqual([]);
  });

  it('shows another spelling of the current height in its plain form, without saving', () => {
    const { input, saved } = renderInput();

    fireEvent.change(input, { target: { value: '04' } });

    expect(input.value).toBe('4');
    expect(saved()).toEqual([]);
  });

  it('keeps the draft when only the window loses focus', async () => {
    const user = userEvent.setup();
    const { input } = renderInput();

    await user.clear(input);
    // The field stays the document's active element.
    fireEvent.blur(input);

    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');
  });

  it('drops the draft when the height changes from outside, also when it changes back', async () => {
    const user = userEvent.setup();
    const { input, change } = renderInput();

    await user.clear(input);
    change(10);
    expect(input.value).toBe('10');

    change(4);
    expect(input.value).toBe('4');
  });
});
