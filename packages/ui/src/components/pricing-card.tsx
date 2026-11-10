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
        borderColor: plan.featured ? identityColors.secondary : "divider",
        borderWidth: plan.featured ? 2 : 1,
        bgcolor: plan.featured ? identityColors.forest : "background.paper",
        backgroundImage: plan.featured ? identityColors.environmentGradient : "none",
        color: plan.featured ? identityColors.paper : identityColors.ink,
        boxShadow: plan.featured ? identityColors.shadowFeatured : identityColors.shadowCard,
        transition: "box-shadow 180ms ease, border-color 180ms ease",
        "&:hover": {
          boxShadow: plan.featured ? identityColors.shadowRaised : identityColors.shadowCard,
        },
        "@media (prefers-reduced-motion: reduce)": { transition: "none" },
      }}
    >
      {plan.featured ? (
        <Chip
          label={featuredLabel}
          sx={{
            position: "absolute",
            top: -15,
            left: 20,
            bgcolor: identityColors.secondary,
            color: identityColors.ink,
          }}
        />
      ) : null}
      <CardContent sx={{ p: 3, flex: 1 }}>
        <Typography
          variant="body2"
          sx={{
            minHeight: 40,
            display: "flex",
            alignItems: "center",
            fontWeight: 700,
            color: plan.featured ? identityColors.mint : "secondary.dark",
          }}
        >
          {plan.audience}
        </Typography>
        <Typography
          id={titleId}
          component="h3"
          variant="h3"
          sx={{
            mt: 1.5,
            fontSize: "1.55rem",
            color: plan.featured ? identityColors.paper : identityColors.ink,
          }}
        >
          {plan.name}
        </Typography>
        <Typography
          variant="body2"
          sx={{
            mt: 1,
            minHeight: 48,
            color: plan.featured ? identityColors.onDark : "text.secondary",
          }}
        >
          {plan.description}
        </Typography>
        <Box
          sx={{
            my: 2.5,
            pt: 2,
            borderTop: 1,
            borderColor: plan.featured ? identityColors.onDarkDivider : "divider",
          }}
        >
          <Typography
            variant="h3"
            component="p"
            sx={{
              fontSize: "2rem",
              lineHeight: 1.2,
              fontVariantNumeric: "tabular-nums",
              color: plan.featured ? identityColors.paper : identityColors.ink,
            }}
          >
            {plan.price}
            {plan.period ? (
              <Box
                component="span"
                sx={{
                  ml: 0.75,
                  color: plan.featured ? identityColors.onDarkMuted : "text.secondary",
                  fontSize: ".82rem",
                  fontWeight: 500,
                }}
              >
                {plan.period}
              </Box>
            ) : null}
          </Typography>
          {plan.note ? (
            <Typography
              variant="body2"
              sx={{
                display: "block",
                mt: 0.5,
                fontSize: ".8rem",
                fontWeight: 600,
                color: plan.featured ? identityColors.onDarkMuted : "text.secondary",
              }}
            >
              {plan.note}
            </Typography>
          ) : null}
          <Box
            component="ul"
            sx={{ display: "flex", flexDirection: "column", gap: 1.4, mt: 2, mb: 0, p: 0, listStyle: "none" }}
          >
            {plan.features.map((feature) => (
              <Box component="li" key={feature} sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
                <CheckRounded
                  fontSize="small"
                  sx={{ mt: 0.2, color: plan.featured ? identityColors.mint : identityColors.success }}
                  aria-hidden="true"
                />
                <Typography
                  variant="body2"
                  sx={{ color: plan.featured ? identityColors.onDark : identityColors.ink }}
                >
                  {feature}
                </Typography>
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
          color={plan.featured ? "secondary" : "inherit"}
          sx={{
            minHeight: 44,
            fontWeight: 650,
            color: plan.featured ? identityColors.ink : identityColors.ink,
            borderColor: plan.featured ? identityColors.secondary : identityColors.border,
            bgcolor: plan.featured ? identityColors.secondary : "transparent",
            "&:hover": {
              bgcolor: plan.featured ? identityColors.mint : identityColors.hover,
              borderColor: plan.featured ? identityColors.mint : identityColors.primary,
            },
          }}
        >
          {ctaLabel}
        </Button>
      </CardActions>
    </Card>
  );
}
