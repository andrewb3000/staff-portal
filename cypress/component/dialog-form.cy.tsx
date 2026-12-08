import DialogForm from '@/components/dialog/dialog-form';
import { RHFAdapter } from '@datum-cloud/datum-ui/form/adapters/rhf';
import { Toaster } from '@datum-cloud/datum-ui/toast';
import { AxiosError } from 'axios';
import { toast } from 'sonner';
import { z } from 'zod';

const schema = z.object({ note: z.string().optional() });

function mountDialog(onSubmit: () => Promise<void>) {
  // The app wraps every form in RHFAdapter (app/root.tsx).
  cy.mount(
    <RHFAdapter>
      <Toaster />
      <DialogForm
        open
        onOpenChange={() => {}}
        title="Rename offer"
        submitText="Save"
        schema={schema}
        requireDirty={false}
        onSubmit={onSubmit}>
        <span />
      </DialogForm>
    </RHFAdapter>
  );
}

describe('DialogForm', () => {
  // Toasts live in a module-level store, so one test's toast outlives its mount.
  beforeEach(() => {
    toast.dismiss();
  });

  it('shows a failure that never reached the API client and stays open', () => {
    mountDialog(() => Promise.reject(new Error('The offer changed meanwhile.')));

    cy.contains('button', 'Save').click();

    cy.get('[data-sonner-toast]').should('have.length', 1);
    cy.contains('[role="dialog"]', 'Rename offer').should('be.visible');
  });

  it('adds no toast for a failed request, which the API client already showed', () => {
    mountDialog(() => Promise.reject(new AxiosError('Request failed with status code 500', '500')));

    cy.contains('button', 'Save').click();

    // Wait for the submit button to finish loading before checking for a toast.
    cy.contains('button', 'Save').should('not.be.disabled');
    cy.get('[data-sonner-toast]').should('not.exist');
    cy.contains('[role="dialog"]', 'Rename offer').should('be.visible');
  });
});
