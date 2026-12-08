import type { Route } from './+types/create';
import { OfferPricingTable } from '@/features/billing';
import { isContractResource } from '@/features/billing/lib/contract';
import {
  buildOfferDiscountSpec,
  isOfferDiscountFormValid,
} from '@/features/billing/lib/offer-discounts';
import {
  chargeTypesForPricings,
  emptyOfferItemsForm,
  offerItemsFormFromSpec,
  type OfferItemsFormValues,
} from '@/features/billing/lib/offer-form';
import { DEFAULT_SERVICE_PRICING_NAMESPACE } from '@/features/billing/utils';
import { SectionCard } from '@/features/milo';
import {
  useBillingDefaultOfferQuery,
  useCreateOfferMutation,
  useOfferDetailQuery,
  useServicePricingListQuery,
} from '@/resources/request/client';
import { offerRoutes } from '@/utils/config/routes.config';
import { metaObject } from '@/utils/helpers';
import { Button } from '@datum-cloud/datum-ui/button';
import { Checkbox } from '@datum-cloud/datum-ui/checkbox';
import { Form } from '@datum-cloud/datum-ui/form';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { z } from 'zod';

export const handle = {
  breadcrumb: () => <Trans>Create</Trans>,
};

export const meta: Route.MetaFunction = () => {
  return metaObject(t`Create Offer`);
};

const offerSchema = z.object({
  name: z
    .string()
    .min(1, 'ID is required')
    .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/, 'Must be a valid Kubernetes name'),
  displayName: z.string().optional(),
});

type OfferFormValues = z.infer<typeof offerSchema>;

export default function Page() {
  const navigate = useNavigate();
  const createMutation = useCreateOfferMutation();
  const pricingsQuery = useServicePricingListQuery();
  const defaultOfferQuery = useBillingDefaultOfferQuery();
  const defaultOfferName = defaultOfferQuery.data ?? '';
  const defaultOfferDetailQuery = useOfferDetailQuery(defaultOfferName);
  const [copyFromDefault, setCopyFromDefault] = useState(false);
  const [items, setItems] = useState<OfferItemsFormValues>(emptyOfferItemsForm);

  // Contract fees belong to one account's contract, not the catalog.
  const pricings = useMemo(
    () => (pricingsQuery.data?.items ?? []).filter((pricing) => !isContractResource(pricing)),
    [pricingsQuery.data?.items]
  );
  const discountsValid = isOfferDiscountFormValid(items.discounts, items.servicePricingNames);
  const canCopyFromDefault =
    !!defaultOfferDetailQuery.data && !pricingsQuery.isLoading && !pricingsQuery.isError;

  // Checking copies the default Offer's items into the form; unchecking clears them.
  const toggleCopyFromDefault = (next: boolean) => {
    setCopyFromDefault(next);
    setItems(
      next
        ? offerItemsFormFromSpec(
            defaultOfferDetailQuery.data?.spec,
            new Set(pricings.map((pricing) => pricing.metadata?.name ?? ''))
          )
        : emptyOfferItemsForm
    );
  };

  const handleSubmit = async (values: OfferFormValues) => {
    if (items.servicePricingNames.length === 0) {
      toast.error(t`Tick at least one service pricing`);
      return;
    }
    if (!discountsValid) {
      toast.error(t`Fix the discounts before creating the Offer`);
      return;
    }
    try {
      await createMutation.mutateAsync({
        name: values.name,
        displayName: values.displayName,
        // An Offer lists the charge types of what it includes.
        chargeTypes: chargeTypesForPricings(pricings, items.servicePricingNames),
        ...buildOfferDiscountSpec(
          items.discounts,
          items.servicePricingNames.map((name) => ({
            name,
            namespace: DEFAULT_SERVICE_PRICING_NAMESPACE,
          }))
        ),
      });
      toast.success(t`Draft Offer created`);
      navigate(offerRoutes.detail(values.name));
    } catch (err) {
      const message = err instanceof Error ? err.message : t`Failed to create Offer`;
      toast.error(message);
    }
  };

  return (
    <div className="m-4">
      <div className="mx-auto max-w-5xl">
        <SectionCard title={<Trans>Create Draft Offer</Trans>}>
          <Form.Root
            className="space-y-6"
            schema={offerSchema}
            defaultValues={{
              name: '',
              displayName: '',
            }}
            onSubmit={handleSubmit}>
            {({ isSubmitting, isDirty, isValid }) => (
              <>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
                  <Form.Field name="name" label={t`ID`} required>
                    <Form.Input placeholder="payg-v1" />
                  </Form.Field>
                  <Form.Field name="displayName" label={t`Display name`}>
                    <Form.Input placeholder="Pay as you go" />
                  </Form.Field>
                </div>

                <div className="flex flex-col gap-3 border-t pt-4">
                  <div>
                    <Text size="sm" weight="medium">
                      <Trans>Service pricings</Trans>
                    </Text>
                    <Text as="p" size="xs" textColor="muted" className="mt-0.5">
                      <Trans>
                        Tick what the offer bills. A ticked row can have its own discount; the rest
                        get the general discount.
                      </Trans>
                    </Text>
                  </div>
                  <label
                    className={
                      canCopyFromDefault
                        ? 'hover:bg-muted/40 flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2.5'
                        : 'flex items-start gap-2 rounded-md border px-3 py-2.5'
                    }>
                    <Checkbox
                      className="mt-0.5"
                      checked={copyFromDefault}
                      disabled={!canCopyFromDefault}
                      onCheckedChange={(next) => toggleCopyFromDefault(next === true)}
                    />
                    <span className="flex flex-col gap-0.5">
                      <Text size="sm" weight="medium">
                        {defaultOfferName
                          ? t`Start with the items on the default offer, "${defaultOfferName}"`
                          : t`Start with the items on the default offer (no default offer is set)`}
                      </Text>
                      <Text size="xs" textColor="muted">
                        <Trans>
                          Ticks its service pricings and copies its discounts. You can change them
                          before creating the draft.
                        </Trans>
                      </Text>
                    </span>
                  </label>
                  <OfferPricingTable
                    pricings={pricings}
                    value={items}
                    onChange={setItems}
                    isLoading={pricingsQuery.isLoading}
                    isError={pricingsQuery.isError}
                    errorMessage={
                      pricingsQuery.error instanceof Error ? pricingsQuery.error.message : undefined
                    }
                  />
                </div>

                <div className="flex justify-end gap-2 border-t pt-4">
                  <Button
                    type="quaternary"
                    theme="borderless"
                    htmlType="button"
                    onClick={() => navigate(offerRoutes.list())}>
                    {t`Cancel`}
                  </Button>
                  <Button
                    htmlType="submit"
                    disabled={
                      !isDirty ||
                      !isValid ||
                      isSubmitting ||
                      items.servicePricingNames.length === 0 ||
                      !discountsValid
                    }
                    loading={isSubmitting}>
                    <Trans>Create draft</Trans>
                  </Button>
                </div>
              </>
            )}
          </Form.Root>
        </SectionCard>
      </div>
    </div>
  );
}
