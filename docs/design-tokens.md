# Design tokens

The colours, sizes and text styles of the UI are in
[`tokens.css`](../web/src/ds/tokens.css). Screens use these and the components
in [`web/src/ds`](../web/src/ds/index.tsx), never colours of their own. This is
what each token is for, and what to keep when changing one.

| Token | Use |
|---|---|
| `--page` | App background behind surfaces; filter bars and toolbars sit on it. text, text-muted and link read on it in both themes. |
| `--surface` | Tables, panels, cards, menus and tooltips. The ground for every text token and for status text. |
| `--hover` | Hovered rows, menu items and ghost buttons; also the neutral badge fill. text, text-muted and link keep 4.5:1 on it. |
| `--selected` | The selected row (with a 2px inset bar in link), the checked menu item, a pressed toggle, the chart's drag-to-zoom range. text, text-muted and link keep 4.5:1 on it. |
| `--border` | 1px hairlines: table rules, panel and card edges, the chart grid. Decorative only, never the only edge of a control. |
| `--border-control` | Edges of inputs, selects, outlined buttons and filter chips: 3:1 on surface and page in both themes, so a control is findable without its label. |
| `--text` | Primary text on page, surface, hover, selected and info-bg (10:1 or more in both themes). |
| `--text-muted` | Secondary text: column headers, timestamps, attribute keys, axis ticks, placeholders. On page, surface, hover, selected and info-bg (4.8:1 or more). |
| `--text-disabled` | Labels of disabled controls only. Below 4.5:1 on purpose (WCAG exempts disabled controls); never for readable text. |
| `--link` | Links, the current tab's bar, the selected row's bar, checked marks. As text on page, surface, hover, selected and info-bg (4.7:1 or more). |
| `--focus` | Keyboard focus ring: 2px solid outline, always visible. An alias of link, so they move together; 3:1 or more on every ground including the status backgrounds. |
| `--primary` | The fill of the one primary button per view. An alias of link. |
| `--primary-hover` | Primary button fill on hover and press. |
| `--on-primary` | Label and icon on a primary or primary-hover fill (5.8:1 light, 8.9:1 dark). Dark text in dark mode because the fill is light there. |
| `--status-error` | Error text and icons: on surface, page, hover, selected and status-error-bg (4.9:1 or more). Problems only. |
| `--status-error-bg` | Tinted ground for error badges and banners, behind status-error. |
| `--status-warn` | Warning text and icons: on surface, page, hover, selected and status-warn-bg (5.2:1 or more). Problems only. |
| `--status-warn-bg` | Tinted ground for warning badges and banners, behind status-warn. |
| `--info-bg` | Info badges and notices; text, text-muted and link read on it. |
| `--nav-bg` | The app's left navigation rail. |
| `--nav-text` | Nav labels and icons on nav-bg (10:1 light, 11.5:1 dark) and on nav-selected. |
| `--nav-selected` | The current nav item's fill. |
| `--nav-text-active` | The current nav item's label on nav-selected (11.7:1 light, 14.8:1 dark). |
| `--chart-1` | Series 1 (blue). Lines, bars, legend keys and service dots only, never text. Service slot 1. |
| `--chart-2` | Series 2 (orange). Lines, bars, legend keys and service dots only, never text. Under 3:1 on white in light mode, so the legend, tooltip and table view carry identity. Never a service colour: orange reads as a problem. |
| `--chart-3` | Series 3 (green). Lines, bars, legend keys and service dots only, never text. Under 3:1 on white in light mode, so the legend, tooltip and table view carry identity. Service slot 2. |
| `--chart-4` | Series 4 (amber). Lines, bars, legend keys and service dots only, never text. Under 3:1 on white in light mode, so the legend, tooltip and table view carry identity. Never a service colour: amber reads as a problem. |
| `--chart-5` | Series 5 (pink). Lines, bars, legend keys and service dots only, never text. Under 3:1 on white in light mode, so the legend, tooltip and table view carry identity. Service slot 4. |
| `--chart-6` | Series 6 (forest). Lines, bars, legend keys and service dots only, never text. Service slot 5. |
| `--chart-7` | Series 7 (violet). Lines, bars, legend keys and service dots only, never text. Service slot 3. |
| `--chart-8` | Series 8 (red). Lines, bars, legend keys and service dots only, never text. Never a service colour: red reads as a problem. |
| `--chart-other` | Every series after the eighth, and the 'Other' bucket. |
| `--shadow-float` | Menus, select lists and tooltips, with a 1px border. |
| `--shadow-panel` | The side panel's left edge, over the list. |
| `--space-1` | Icon to label; badge padding. |
| `--space-2` | Inside controls and cells; between chips. |
| `--space-3` | Cell padding at the row edges; between toolbar groups. |
| `--space-4` | Panel and card padding. |
| `--space-5` | Between a panel's sections. |
| `--space-6` | Page gutters. |
| `--space-8` | Empty-state padding. |
| `--radius` | Every corner: controls, chips, badges, panels, menus, tooltips. |
| `--radius-full` | Service and series dots only. |
| `--control-sm` | Small buttons, filter chips, inputs inside panels. |
| `--control-md` | Default height of buttons, inputs and selects. |
| `--row-list` | List rows such as logs (26 to 28px). |
| `--row-summary` | Summary table rows (36 to 40px). |
| `--tab-height` | Tabs. |
| `--nav-width` | The navigation rail. |
| `--panel-width` | The side panel's default width; it never passes 70% of the list. |
| `--text-ui-title` | Page titles in the top bar. One per view. |
| `--text-ui-heading` | Side panel titles and section headings. |
| `--text-ui-body` | Default interface text: controls, cells, prose. |
| `--text-ui-body-strong` | Emphasis inside body: button labels, the current tab, values in tooltips. |
| `--text-ui-label` | Column headers, field labels, chip keys, legend names. |
| `--text-ui-caption` | Status badge text (log levels in capitals) and axis ticks (weight 400). |
| `--text-mono-body` | Log messages, queries, IDs, timestamps and attribute values. |
| `--text-mono-strong` | The matched term or key part inside code. |
