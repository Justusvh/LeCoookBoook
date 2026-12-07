## Art Direction
Le CoookBoook is playful, organized, and approachable, using a vibrant palette and soft geometry to make recipe management feel like a joyful task rather than a chore. Avoid rigid corporate layouts; lean into rounded corners, friendly typography, and intuitive, icon-heavy navigation.

## CSS Custom Properties
:root {
--bg: #FAFAF9;
--surface: #FFFFFF;
--surface-raised: #F5F5F4;
--text-primary: #1C1917;
--text-secondary: #57534E;
--text-muted: #A8A29E;
--border: #E7E5E4;
--primary: #F59E0B;
--primary-hover: #D97706;
--primary-foreground: #FFFFFF;
--accent: #10B981;
--success: #22C55E;
--warning: #F59E0B;
--danger: #EF4444;
--font-sans: 'Inter', sans-serif;
--spacing-2: 2px;
--spacing-4: 4px;
--spacing-8: 8px;
--spacing-12: 12px;
--spacing-16: 16px;
--spacing-24: 24px;
--spacing-32: 32px;
--spacing-48: 48px;
--spacing-64: 64px;
--radius-md: 8px;
--radius-lg: 16px;
--shadow-sm: 0 1px 2px rgba(0,0,0,0.05);
--shadow-lg: 0 10px 15px -3px rgba(0,0,0,0.1);
--width-sm: 400px;
--width-md: 800px;
--width-lg: 1200px;
--transition: 0.2s ease-in-out;
}

## Typography
- Display: 48px, 1.2, 800 weight.
- H1: 32px, 1.3, 700 weight.
- H2: 24px, 1.4, 600 weight.
- H3: 18px, 1.4, 600 weight.
- Body: 16px, 1.6, 400 weight.
- Small: 14px, 1.5, 400 weight.
- Label: 12px, 1.4, 600 weight, uppercase.

## Component Rules
- Buttons: Height 48px, padding 0 24px, border-radius var(--radius-md). Primary: bg var(--primary), text var(--primary-foreground). Ghost: bg transparent, border 1px var(--border).
- Inputs: Height 48px, border 1px var(--border), padding 0 12px, border-radius var(--radius-md).
- Cards: Background var(--surface), border 1px solid var(--border), shadow var(--shadow-sm), radius var(--radius-lg).
- Focus: Outline 2px solid var(--primary), offset 2px.
- Accessibility: Minimum 44x44px touch targets, with the selected compact recipe-rating controls using 30x32px buttons. Contrast ratio > 4.5:1.
