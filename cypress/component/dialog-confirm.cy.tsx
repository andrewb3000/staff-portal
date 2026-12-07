import DialogConfirm from '@/components/dialog/dialog-confirm';
import { Toaster } from '@datum-cloud/datum-ui/toast';
import { AxiosError } from 'axios';
import { toast } from 'sonner';

function mountDialog(onConfirm: () => Promise<void>) {
  cy.mount(
    <>
      <Toaster />
      <DialogConfirm
        open
        onOpenChange={() => {}}
        title="Delete grant"
        description="The organization loses this quota."
        confirmText="Delete"
        variant="destructive"
        onConfirm={onConfirm}
      />
    </>
  );
}

describe('DialogConfirm', () => {
  // Toasts live in a module-level store, so one test's toast outlives its mount.
  beforeEach(() => {
    toast.dismiss();
  });

  it('shows a failure that never reached the API client and stays open', () => {
    mountDialog(() => Promise.reject(new Error('The grant changed meanwhile.')));

    cy.contains('button', 'Delete').click();

    cy.get('[data-sonner-toast]').should('have.length', 1);
    cy.contains('[role="dialog"]', 'Delete grant').should('be.visible');
  });

  it('adds no toast for a failed request, which the API client already showed', () => {
    mountDialog(() => Promise.reject(new AxiosError('Request failed with status code 500', '500')));

    cy.contains('button', 'Delete').click();

    // Wait for the confirm button to finish loading before checking for a toast.
    cy.contains('button', 'Delete').should('not.be.disabled');
    cy.get('[data-sonner-toast]').should('not.exist');
    cy.contains('[role="dialog"]', 'Delete grant').should('be.visible');
  });
});
