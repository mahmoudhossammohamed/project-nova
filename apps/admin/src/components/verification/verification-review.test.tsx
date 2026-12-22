import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerificationRequestView } from '@/lib/api/schemas';
import { navigation } from '@/test/navigation-mock';
import { renderWithProviders } from '@/test/render';
import { VerificationReview } from './verification-review';

const actions = vi.hoisted(() => ({
  approveVerificationAction: vi.fn(),
  rejectVerificationAction: vi.fn(),
}));
vi.mock('@/actions/moderation', () => actions);
vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

const request: VerificationRequestView = {
  id: 'v1',
  user: { id: 'u1', username: 'jane', displayName: 'Jane', avatarUrl: null, isVerified: false },
  status: 'PENDING',
  category: 'creator',
  submittedInfo: {
    fullName: 'Jane Doe',
    statement: 'I make videos',
    links: [],
    documents: [],
  },
  reviewer: null,
  reviewNote: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  reviewedAt: null,
  isAppeal: false,
  appealOfId: null,
  appealStatement: null,
  expiresAt: null,
  evidencePurgedAt: null,
};

beforeEach(() => {
  navigation.reset('/verification');
  for (const fn of Object.values(actions)) fn.mockReset().mockResolvedValue({ ok: true });
});

async function open(view: VerificationRequestView, canReview = true) {
  renderWithProviders(<VerificationReview request={view} canReview={canReview} />);
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  return screen.getByRole('dialog');
}

describe('VerificationReview', () => {
  it('does not mark ordinary requests as appeals', async () => {
    const dialog = await open(request);
    expect(within(dialog).queryByText('Appeal')).not.toBeInTheDocument();
    expect(within(dialog).getByText('No documents were uploaded.')).toBeInTheDocument();
  });

  it('flags appeals and shows the appeal statement', async () => {
    const dialog = await open({
      ...request,
      isAppeal: true,
      appealOfId: 'v0',
      appealStatement: 'The rejection missed my press coverage.',
    });
    expect(within(dialog).getByText('Appeal')).toBeInTheDocument();
    expect(within(dialog).getByText('The rejection missed my press coverage.')).toBeInTheDocument();
  });

  it('shows when an approved verification expires', async () => {
    const dialog = await open({
      ...request,
      status: 'APPROVED',
      expiresAt: '2027-03-04T00:00:00.000Z',
    });
    expect(within(dialog).getByText('Verification expires')).toBeInTheDocument();
    expect(dialog.querySelector('time[datetime="2027-03-04T00:00:00.000Z"]')).not.toBeNull();
  });

  it('explains that purged evidence is gone instead of saying nothing was uploaded', async () => {
    const dialog = await open({
      ...request,
      status: 'APPROVED',
      evidencePurgedAt: '2026-06-01T00:00:00.000Z',
    });
    expect(
      within(dialog).getByText(/documents were deleted after the retention/i),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText('No documents were uploaded.')).not.toBeInTheDocument();
  });

  it('explains the self-review rule when the API refuses the decision', async () => {
    actions.approveVerificationAction.mockResolvedValue({
      ok: false,
      error: {
        code: 'INSUFFICIENT_PERMISSIONS',
        message: 'You do not have permission to do that.',
      },
    });
    const dialog = await open(request);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        /cannot review your own request/i,
      ),
    );
  });
});
