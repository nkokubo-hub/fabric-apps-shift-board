import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import fixture from '@/test/fixtures/kyoto-umeda.json';
import { storeFromImport } from '@/test/store-from-import';

import type { ImportFile } from './import-file';

const saveSetting = vi.fn(async (k: string, v: string) => void [k, v]);
vi.mock('./db', async (orig) => {
  const real = await orig<typeof import('./db')>();
  return {
    ...real,
    loadStore: () => Promise.resolve(storeFromImport(fixture as unknown as ImportFile)),
    saveSetting: (k: string, v: string) => saveSetting(k, v),
  };
});

import { SettingsScreen } from './AdminScreens';

describe('SettingsScreen', () => {
  it('saves the wish deadline (months) and the confirm target (days)', async () => {
    render(<SettingsScreen />);
    const lead = await screen.findByRole('spinbutton', { name: '希望の締切（か月前）' });
    await screen.findByDisplayValue('14');
    fireEvent.change(lead, { target: { value: '2' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: '確定の目安（日前）' }), { target: { value: '10' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '保存する' })));
    expect(saveSetting).toHaveBeenCalledWith('wishLeadMonths', '2');
    expect(saveSetting).toHaveBeenCalledWith('confirmLeadDays', '10');
  });

  it('refuses a wish deadline outside 1〜3 months', async () => {
    saveSetting.mockClear();
    render(<SettingsScreen />);
    fireEvent.change(await screen.findByRole('spinbutton', { name: '希望の締切（か月前）' }), { target: { value: '5' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '保存する' })));
    expect(screen.getByRole('alert')).toHaveTextContent('1〜3 か月');
    expect(saveSetting).not.toHaveBeenCalled();
  });
});
