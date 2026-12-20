import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminCategory } from '@/lib/api/schemas';
import { navigation } from '@/test/navigation-mock';
import { renderWithProviders } from '@/test/render';
import { CategoryFormDialog } from './category-form-dialog';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/actions/content', () => ({ saveCategoryAction: save }));
vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

const existing: AdminCategory = {
  id: 'cat1',
  slug: 'travel',
  name: 'Travel',
  description: 'Trips',
  iconKey: 'plane',
  sortOrder: 4,
  isActive: true,
  translations: { ar: { name: 'سفر', description: '' } },
  videosCount: 12,
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: null,
};

beforeEach(() => {
  navigation.reset();
  save.mockReset().mockResolvedValue({ ok: true, data: undefined });
});

describe('CategoryFormDialog', () => {
  it('derives the slug from the name until the slug is edited manually', async () => {
    renderWithProviders(<CategoryFormDialog open onOpenChange={vi.fn()} />);
    await userEvent.type(screen.getByLabelText(/^Name/), 'Street Food!');
    expect(screen.getByLabelText(/^Slug/)).toHaveValue('street-food');
    fireEvent.change(screen.getByLabelText(/^Slug/), { target: { value: 'custom-slug' } });
    await userEvent.type(screen.getByLabelText(/^Name/), ' More');
    expect(screen.getByLabelText(/^Slug/)).toHaveValue('custom-slug');
  });

  it('shows validation errors and does not call the API for invalid input', async () => {
    renderWithProviders(<CategoryFormDialog open onOpenChange={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getAllByText(/required|at least/i).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/^Name/)).toBeInvalid();
  });

  it('rejects malformed slugs, icon keys and locales', async () => {
    renderWithProviders(<CategoryFormDialog open onOpenChange={vi.fn()} />);
    await userEvent.type(screen.getByLabelText(/^Name/), 'Music');
    fireEvent.change(screen.getByLabelText(/^Slug/), { target: { value: 'Not A Slug' } });
    fireEvent.change(screen.getByLabelText(/^Icon key/), { target: { value: '<svg>' } });
    await userEvent.click(screen.getByRole('button', { name: 'Add translation' }));
    await userEvent.type(screen.getByLabelText('Locale'), 'xx_YY');
    await userEvent.type(screen.getByLabelText(/^Name \(/), 'Musique');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText(/lowercase letters, numbers and single hyphens/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Slug/)).toBeInvalid();
    expect(screen.getByLabelText(/^Icon key/)).toBeInvalid();
  });

  it('submits normalised values for a new category and closes', async () => {
    const onOpenChange = vi.fn();
    renderWithProviders(<CategoryFormDialog open onOpenChange={onOpenChange} />);
    await userEvent.type(screen.getByLabelText(/^Name/), 'Music');
    fireEvent.change(screen.getByLabelText(/^Sort order/), { target: { value: '7' } });
    await userEvent.click(screen.getByRole('button', { name: 'Add translation' }));
    await userEvent.type(screen.getByLabelText('Locale'), 'ar');
    await userEvent.type(screen.getByLabelText(/^Name \(ar\)/), 'موسيقى');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(save).toHaveBeenCalledTimes(1);
    const input = save.mock.calls[0]![0];
    expect(input.id).toBeUndefined();
    expect(input.values).toMatchObject({
      name: 'Music',
      slug: 'music',
      sortOrder: '7',
      isActive: true,
      translations: { ar: { name: 'موسيقى' } },
    });
  });

  it('pre-fills when editing and sends the id', async () => {
    renderWithProviders(<CategoryFormDialog open onOpenChange={vi.fn()} category={existing} />);
    expect(screen.getByRole('dialog', { name: 'Edit category' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Slug/)).toHaveValue('travel');
    expect(screen.getByLabelText('Locale')).toHaveValue('ar');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0].id).toBe('cat1');
  });

  it('keeps the dialog open and shows server errors (e.g. duplicate slug) on the field', async () => {
    save.mockResolvedValue({
      ok: false,
      error: {
        code: 'CONFLICT',
        message: 'Slug already in use',
        fieldErrors: { slug: 'Slug already in use' },
      },
    });
    const onOpenChange = vi.fn();
    renderWithProviders(<CategoryFormDialog open onOpenChange={onOpenChange} />);
    await userEvent.type(screen.getByLabelText(/^Name/), 'Music');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findAllByText('Slug already in use')).length).toBeGreaterThan(0);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByLabelText(/^Slug/)).toBeInvalid();
  });
});
