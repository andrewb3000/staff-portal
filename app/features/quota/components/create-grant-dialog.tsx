import { isNamedUnit, toBaseAmount, type GrantableResource } from '../lib/quota-registrations';
import { DialogForm } from '@/components/dialog';
import { Form } from '@datum-cloud/datum-ui/form';
import { toast } from '@datum-cloud/datum-ui/toast';
import { useLingui } from '@lingui/react/macro';
import type { ComMiloapisQuotaV1Alpha1ResourceGrant } from '@openapi/quota.miloapis.com/v1alpha1';
import { useMemo } from 'react';
import z from 'zod';

interface CreateGrantDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the consumer can be granted, from `grantableResources`. */
  resources: GrantableResource[];
  loading?: boolean;
  /** The resource list failed to load. */
  loadError?: boolean;
  /** The organization or project receiving the grant. */
  consumerName: string;
  createGrantFn: (payload: ComMiloapisQuotaV1Alpha1ResourceGrant['spec']) => Promise<unknown>;
}

/** The amount, labelled with the picked resource's unit and described by it. */
function AmountField({ resources }: { resources: GrantableResource[] }) {
  const { t } = useLingui();
  const resourceType = (Form.useWatch('resourceType') as string | undefined) ?? '';
  const resource = resources.find((item) => item.resourceType === resourceType);
  return (
    <Form.Field
      name="amount"
      label={
        resource && isNamedUnit(resource.displayUnit)
          ? t`Amount (${resource.displayUnit})`
          : t`Amount`
      }
      description={resource ? resource.description : t`Pick a resource to see what it limits.`}
      required>
      <Form.Input type="number" min={1} step={1} />
    </Form.Field>
  );
}

/**
 * Grant a quota amount for one resource (#350). One resource per grant, so a
 * quota raised here can still be lowered from Edit Quota (#343).
 */
export function CreateGrantDialog({
  open,
  onOpenChange,
  resources,
  loading,
  loadError,
  consumerName,
  createGrantFn,
}: CreateGrantDialogProps) {
  const { t } = useLingui();

  const options = useMemo(
    () =>
      resources.map((resource) => ({
        value: resource.resourceType,
        label: resource.displayName,
        description: resource.resourceType,
      })),
    [resources]
  );

  const schema = z.object({
    resourceType: z.string().nonempty(t`Pick a resource`),
    amount: z.coerce
      .number()
      .int(t`Enter a whole number`)
      .positive(t`Enter an amount above 0`),
  });

  const handleCreate = async ({ resourceType, amount }: z.infer<typeof schema>) => {
    const resource = resources.find((item) => item.resourceType === resourceType);
    if (!resource) return;
    await createGrantFn({
      consumerRef: {
        apiGroup: resource.consumerType.apiGroup,
        kind: resource.consumerType.kind,
        name: consumerName,
      },
      allowances: [{ resourceType, buckets: [{ amount: toBaseAmount(amount, resource) }] }],
    });
    toast.success(t`Grant created successfully`);
  };

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={t`Create Grant`}
      description={t`Adds to this resource's limit. You can lower it later from Edit Quota on the Usage tab.`}
      submitText={t`Create`}
      cancelText={t`Cancel`}
      onSubmit={handleCreate}
      schema={schema}
      defaultValues={{ resourceType: '', amount: 1 }}>
      <Form.Field name="resourceType" label={t`Resource`} required>
        <Form.Autocomplete
          modal
          placeholder={t`Select a resource...`}
          searchPlaceholder={t`Search resources...`}
          options={options}
          loading={loading}
          emptyContent={loadError ? t`Couldn't load resources.` : t`No resources found.`}
        />
      </Form.Field>
      <AmountField resources={resources} />
    </DialogForm>
  );
}
