# Phase 2 review — cooking several dishes

Branch `codex/multi-dish-cooking-phase-2` starts at `9a3f148` on `main`. Phase 1 already provided dish tabs. This branch adds guidance across dishes, a shared forecast, and piece and batch scaling. It is a review snapshot. The regression suite, browser checks and deployment are pending.

Read the [workspace rules](../AGENTS.md) and [development guide](development.md#measurements-shopping-and-cooking) before continuing. For the complete branch diff, use `git diff 9a3f148...HEAD` from the Neon worktree. A branch push does not release Pages.

## What the cook expects

Start with a main, choose servings and add a side during prep. **+ Add dish** stays visible during prep. Later it is available through Ingredients or the menu. The shared checklist groups ingredients and prep notes by recipe. Each dish initially follows the first dish’s servings, with an independent override and a **Match** option.

The main action should guide one cook through a single sequence. Tabs allow manual changes. **View order** explains the forecast. **Back** and **Next** retrace the actual screens visited across dishes without changing completion or restarting timers. Returning to the live step ends review.

## Where to start reading

| File | Responsibility |
| --- | --- |
| [mealSchedule.js](../frontend/mealSchedule.js) | `plan(meal, now)` builds per-dish queues, assigns work and waits, then shifts tasks toward a shared finish. Times are offsets in seconds. `focus` is the current suggestion. `check` is the next running wait to expire. `finish` is the latest scheduled end. |
| [cookSession.js](../frontend/cookSession.js) | Pinned recipe snapshots, quantities, `isWait`, timer expiry, and tab-local storage. Identify a step by dish key and one-based index. Zero is prep and −1 is deferred prep. `trail` and `cursor` handle review. `interrupted` holds the return position during a check. |
| [cookMode.js](../frontend/cookMode.js) | `followMeal` replans after progress. `waitAction` and `followWait` start or continue work. `updateTimers` detects expiry. Follow `showCheck` → `pendingWait` → `resumeAfterCheck` for interruptions. A real countdown keeps running while the estimate for interrupted untimed work pauses. |
| [cookMealView.js](../frontend/cookMealView.js) | Dish tabs, portions, checklist, ETA, time saved and next-task cue. Shopping list aggregation stays separate in [shoppingList.js](../frontend/shoppingList.js). |
| [recipeSchedule.js](../frontend/recipeSchedule.js) | Shared recipe validation, yield inference, instruction substitution and batch count. [forms.js](../frontend/forms.js), [recipeImport.js](../frontend/recipeImport.js) and [app.js](../frontend/app.js) cover editing, import, recipe display and entry into cooking. |

The planner forecasts work. Only cooking actions change completion or start a countdown. A dish can have its own linked **Meanwhile** work as well as a concurrent task in another dish. Keep scheduled recipes and the written-order fallback in scope when reviewing changes.

## Review cases and expected outcomes

These examples describe expected behavior. Validation is pending. [Cooking tests](../tests/cook-mode.test.cjs) include a simulated clock and a `dinner()` helper.

1. **Finish together.** A 30-minute bake and a 20-minute roast that can run together should start ten minutes apart and finish in about 30 minutes. Two tasks that both require constant attention still consume separate time. Do not cap the ETA at the duration of the longest dish.
2. **Fill a wait.** Start an eight-minute simmer, then follow 30 seconds of prep, two minutes of mixing and five minutes of chopping. With 30 seconds left, a 90-second monitored task should wait. A second hands-off timer can start during the first wait. Final plating can be delayed.
3. **Interrupt and resume.** With three minutes of simmering left, start five minutes of untimed prep. At expiry the guide should show the simmer. After **Checked · Resume**, the original step should have about two minutes of estimated work left. Also review simultaneous expiries, extending a timer, reload during the check, Back, and a real countdown running on the interrupted dish.
4. **Avoid double counting.** If four minutes of linked prep fit in a wait and the prep needs five minutes, only the remaining minute belongs after the wait. Ordinary untimed steps use five minutes, untimed Finish steps use two, and explicit durations win. Advance waits are outside the forecast.
5. **Scale pieces.** For 11 pieces cooked four at a time for two minutes, expect three separate countdowns and six minutes total. Check changes to servings and piece overrides, ingredient scaling, and text such as “each side” that should not multiply the timer.

## Open review questions

- **ETA accuracy.** The planner uses a greedy order for one cook. It has no oven or pan capacity model. Compare the order and ETA before and after each timer starts. Look for idle gaps, especially when two waits have their own linked prep. The gap rule permits partial work on untimed prep when at least a minute remains.
- **Wait recognition.** Explicit timing metadata takes precedence. Unmarked steps use English wording and timer duration. The staging example is Agrodolce Chicken & Wild Rice Salad, step 5, with an eight-minute simmer. Review ambiguous instructions that also require stirring or turning. There is no per-timer opt-in checkbox.
- **Navigation during alarms.** Check that a user cannot lose the interrupted position or silently complete another dish. Pay particular attention to manual tab changes, timer controls, an immediate follow-up after the wait, and two alarms close together.
- **Persistence and rollout.** Optional recipe `yield_count` and timed step `batch_size` live in recipe JSON. `{count}` substitutes the scaled yield. An explicit batch size of zero forces a single countdown. [Neon storage](../neon/store.mjs) preserves these fields. No SQL migration is included. Before deployment, review the [Neon rollout](neon.md#production-rollout) and ensure the Function accepts the new fields before releasing Pages. The new planner must stay in both [index.html](../index.html) and [Pages staging](../scripts/stage-pages.cjs).

## Validation status

During iteration the workspace defers automated, manual browser and smoke tests until an explicit **finalise** or **deploy** request. At that point follow the [finish workflow](../AGENTS.md#finish-a-task), including `node --test` on Node.js 22 or newer. Coverage also changed in [dashboard](../tests/dashboard-filters.test.cjs), [editor](../tests/recipe-editor.test.cjs), [import](../tests/recipe-import.test.cjs) and [Neon storage](../tests/neon-store.test.mjs) tests. For a requested local preview, use `node scripts/preview.mjs` with the [staging setup](neon.md#stage-and-preview).
