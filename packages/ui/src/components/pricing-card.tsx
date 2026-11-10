import CheckRounded from "@mui/icons-material/CheckRounded";
import { Box, Button, Card, CardActions, CardContent, Chip, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { identityColors } from "../tokens";

export type PricingPlan = {
  id: string;
  name: string;
  audience: string;
  description: string;
  price: string;
  /** Shown after the price, e.g. "/ month USD". Empty for custom pricing. */
  period?: string;
  note?: string;
  features: string[];
  featured?: boolean;
};

/** One plan in a pricing grid. Text must already be translated. */
export function PricingCard({
  plan,
  ctaLabel,
  ctaHref,
  featuredLabel = "Popular choice",
}: {
  plan: PricingPlan;
  ctaLabel: ReactNode;
  ctaHref: string;
  featuredLabel?: string;
}) {
  const titleId = `${plan.id}-title`;
  return (
    <Card
      aria-labelledby={titleId}
      sx={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        overflow: "visible",
        borderRadius: 3,
        borderColor: plan.featured ? "secondary.main" : "divider",
        borderWidth: plan.featured ? 2 : 1,
        boxShadow: plan.featured ? identityColors.shadowFeatured : undefined,
        mt: plan.featured ? 1 : 0,
      }}
    >
      {plan.featured ? (
        <Chip
          label={featuredLabel}
          color="secondary"
          sx={{ position: "absolute", top: -15, left: 20, color: identityColors.ink }}
        />
      ) : null}
      <CardContent sx={{ p: 3, flex: 1 }}>
        <Typography variant="body2" color="secondary.dark" sx={{ fontWeight: 700 }}>
          {plan.audience}
        </Typography>
        <Typography id={titleId} component="h3" variant="h3" sx={{ mt: 1.5, fontSize: "1.55rem" }}>
          {plan.name}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1, minHeight: 48 }}>
          {plan.description}
        </Typography>
        <Box sx={{ my: 2.5, pt: 2, borderTop: 1, borderColor: "divider" }}>
          <Typography variant="h3" component="p" sx={{ fontSize: "2rem" }}>
            {plan.price}
            {plan.period ? (
              <Box
                component="span"
                sx={{ ml: 0.75, color: "text.secondary", fontSize: ".82rem", fontWeight: 500 }}
              >
                {plan.period}
              </Box>
            ) : null}
          </Typography>
          {plan.note ? (
            <Typography variant="overline" color="text.secondary">
              {plan.note}
            </Typography>
          ) : null}
          <Box
            component="ul"
            sx={{ display: "flex", flexDirection: "column", gap: 1.4, mt: 2, mb: 0, p: 0, listStyle: "none" }}
          >
            {plan.features.map((feature) => (
              <Box component="li" key={feature} sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
                <CheckRounded color="success" fontSize="small" sx={{ mt: 0.2 }} aria-hidden="true" />
                <Typography variant="body2">{feature}</Typography>
              </Box>
            ))}
          </Box>
        </Box>
      </CardContent>
      <CardActions sx={{ px: 3, pb: 3, pt: 0 }}>
        <Button
          href={ctaHref}
          fullWidth
          variant={plan.featured ? "contained" : "outlined"}
          color={plan.featured ? "primary" : "inherit"}
        >
          {ctaLabel}
        </Button>
      </CardActions>
    </Card>
  );
}
