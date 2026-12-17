# Demo GIF from the saved Quibi vet, not a new model run

Date: 2026-12-16

## Context

The README needs a short terminal GIF of `council vet` before a public launch. A fresh vet calls Claude, Gemini, and Grok and takes several minutes. A saved run already exists: a Quibi-style idea, 355 seconds, verdict no-go.

## Options

1. Run `council vet` again and record that terminal.
2. Render the GIF from the saved log. The typed prompt is not in the log, so the command line is a short reconstruction from the idea breakdown in that same verdict. The caption states the real 355 seconds. No other on-screen line is written for the GIF.

## Decision

Option 2.

## Why

The launch copy is supposed to show a real verdict, and a new run would spend three model subscriptions to produce another one. The saved log already has the seat table, the researcher line, the no-go verdict, and the Why sentences with their source URLs. `docs/make-demo-vet-gif.py` refuses a terminal line that is not in `docs/demo-vet-quibi.txt`, aside from the reconstructed command, the caption, and the repository URL.
