import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DateFilterDialog } from './DateFilterDialog';

describe('DateFilterDialog', () => {
  it('applies a concrete shortcut as a single day and keeps the draft until Apply', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(
      <DateFilterDialog
        open
        initial={null}
        todayKey="2026-09-14"
        onApply={onApply}
        onClear={() => undefined}
        onClose={() => undefined}
      />
    );
    await user.click(screen.getByRole('button', { name: '近 7 天' }));
    expect(onApply).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '应用' }));
    expect(onApply).toHaveBeenCalledWith({ from: '2026-09-08', to: '2026-09-14' });
  });

  it('uses the requested date as a single day and toggles it off on a second click', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(
      <DateFilterDialog
        open
        initial={null}
        todayKey="2026-09-14"
        onApply={onApply}
        onClear={() => undefined}
        onClose={() => undefined}
      />
    );
    await user.click(screen.getByRole('gridcell', { name: '2026-09-14' }));
    expect(screen.getByText('已选择 2026-09-14')).toBeInTheDocument();
    await user.click(screen.getByRole('gridcell', { name: '2026-09-14' }));
    expect(screen.getByRole('button', { name: '应用' })).toBeDisabled();
  });
});
