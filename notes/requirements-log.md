# Requirements log

This is the public, evolving record of product requirements. Detailed designs
will live in `docs/specs/` after discussion and approval.

## Editing and presentation

- Professional notation and tablature editing on Linux.
- A vertical score view is sufficient for the first usable version.
- Parts may have independent visual and structural repetitions, coordinated by
  an explicit shared performance timeline.

## File handling

- Read modern and legacy score and tablature formats directly.
- Save using a selected supported version rather than requiring a separate
  import/export workflow.
- Before a lossy save, show what will be deleted, approximated, flattened, or
  otherwise represented differently.

## Musical model

- Support pickup measures without artificial rests.
- Represent and validate a complementary ending measure while allowing
  intentional exceptions to be reported as warnings.
- Leave room for partial internal measures, cadenzas, changing meters, and
  independently aligned parts.

## Playback

- Provide reliable MIDI scheduling, routing, and library integration.
- Keep notation semantics independent from optional sound-generation systems.

## Composition assistance

- Infer tonal context using surrounding measures while preserving manually
  declared key changes.
- Report probable modulations instead of silently changing declared notation.
- Highlight scale-compatible notes and harmonic context as suggestions only.
- Never block or silently correct notes outside the current scale.
- Plan for an optional AI assistant that proposes changes through structured,
  reviewable operations.
