# Shared interface correction — 2026-12-13

The owner console and building interface now share root-scoped layout rules in src/styles/layout.css. This removes accumulated form spacing, prevents lazy vendor styles from changing layout geometry, and gives small screens explicit toolbar, capacity-card, table-card and form layouts.

Checks completed before deployment:

- TypeScript and production build succeeded.
- 40 logic/authorization tests passed.
- 127 browser checks passed at 320, 375, 390, 430, 768, 1024 and 1440 pixels.
- Toolbar button height and scroll access to login submission at 375×480 were explicitly checked.
- Screenshots of the owner console, building residents, parking capacity and login screens were visually reviewed. Screenshots remain in ignored build/responsive/.

The revision changes presentation only. The Cognito pools, resident codes, household rules, reservations and customer data remain configured as before.
