import test from "node:test"
import assert from "node:assert/strict"
import {
  CHOICES,
  CHOICE_DELIMITER,
  CHOICE_FIELDS,
  choiceLabel,
  choiceListLabel,
  computeRr,
  EMOTIONS,
  ENTRY_ORDERS,
  EXIT_REASONS,
  isChoice,
  isChoiceList,
  KILLZONES,
  MISTAKES,
  MULTI_CHOICE_FIELDS,
  normalizeChoices,
  parseChoices,
  serializeChoices,
  SIGNALS,
  SINGLE_CHOICE_FIELDS,
  STRATEGIES,
  TIMEFRAMES,
  TRENDS,
} from "@/lib/services/journalFields"
import {
  MAX_NOTES_LENGTH,
  mergeOverride,
  normalizeNotes,
  resolveTrade,
} from "@/lib/services/overridesService"
import { buildTradesCsv, EXPORT_COLUMNS } from "@/lib/services/exportService"
import type { Trade } from "@/types"

function trade(over: Partial<Trade> & { id: string; exchange: string }): Trade {
  return {
    ticker: "BTCUSDT",
    positionSize: 1,
    tp: null,
    sl: null,
    openTime: "2026-08-01T00:00:00.000Z",
    closeTime: "2026-08-02T00:00:00.000Z",
    pnl: 10,
    ...over,
  }
}

function parseCsv(csv: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]
    if (quoted) {
      if (c === '"') {
        if (csv[i + 1] === '"') { field += '"'; i++ }
        else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ",") { row.push(field); field = "" }
    else if (c === "\r") { /* consumed with the \n */ }
    else if (c === "\n") { row.push(field); field = ""; rows.push(row); row = [] }
    else field += c
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row) }
  return rows
}

// ------------------------------------------------------------- vocabularies

test("the choice vocabularies hold exactly the agreed options", () => {
  assert.deepEqual(STRATEGIES, ["orderflow", "pa", "macro"])
  assert.deepEqual(TIMEFRAMES, ["5m", "15m", "1h"])
  assert.deepEqual(KILLZONES, ["asia", "london", "nyam", "nypm", "weekend", "outside"])
  assert.deepEqual(EXIT_REASONS, ["tp1", "tp2", "sl", "be", "manual"])
  assert.equal(MISTAKES.length, 16)
})

test("'weekend' is a selectable killzone with a readable label", () => {
  // Trades taken on Saturday/Sunday were collapsing into 'outside'; they get
  // their own tag (20261115111400 widened the DB CHECK to match).
  assert.equal(isChoice("killzone", "weekend"), true)
  assert.equal(isChoice("killzone", "saturday"), false)
  assert.equal(choiceLabel("weekend"), "Weekend")
})

test("the mistake list no longer carries a 'no mistake' tag", () => {
  // With several mistakes tickable at once, an empty list already says it, and
  // a "No mistake" box next to fifteen real ones only invites ticking both.
  assert.equal(MISTAKES.includes("none" as never), false)
  assert.equal(isChoice("mistake", "none"), false)
  // "reviewed and clean" is rulesOK's job, and it still distinguishes itself
  // from "not reviewed" — false is stored, undefined is not.
  assert.deepEqual(mergeOverride({}, { rulesOK: true }), { rulesOK: true })
  assert.equal(mergeOverride({}, { rulesOK: null }), null)
})

test("the 'should not have been trading' mistakes group together", () => {
  // Neither is about the trade itself — both say the user was in no state to be
  // taking one, so they sit next to each other rather than among the entry tags.
  assert.ok(isChoice("mistake", "over_2_losses_today"))
  assert.ok(isChoice("mistake", "decided_while_tired"))
  assert.equal(choiceLabel("decided_while_tired"), "Took a decision while tired")
  assert.equal(
    MISTAKES.indexOf("decided_while_tired"),
    MISTAKES.indexOf("over_2_losses_today") + 1
  )
})

test("the two 'did not wait' mistakes are both taggable", () => {
  // Rushing in before the setup even forms and failing to wait for displacement
  // to confirm it are separate errors. They no longer sit adjacent — the list
  // is frequency-ordered (20261124-0931) and rushed_no_setup is the second most
  // common mistake while no_displacement has barely happened — but both remain
  // taggable with readable labels.
  assert.ok(isChoice("mistake", "rushed_no_setup"))
  assert.ok(isChoice("mistake", "no_displacement"))
  assert.equal(choiceLabel("rushed_no_setup"), "Rushed, did not wait for the setup")
  assert.equal(choiceLabel("no_displacement"), "Did not wait for displacement")
})

test("the entry-context mistakes are both taggable", () => {
  // Both describe something wrong about *where* the entry was taken. They no
  // longer sit adjacent under the frequency order (20261124-0931) — entered
  // against liquidity is the third most common mistake, entry outside the
  // killzone has barely happened — but both remain taggable with readable
  // labels.
  assert.ok(isChoice("mistake", "entry_outside_killzone"))
  assert.ok(isChoice("mistake", "entered_against_liquidity"))
  assert.equal(
    choiceLabel("entered_against_liquidity"),
    "Entered against thick liquidity on the other side"
  )
})

test("both break-even failures are taggable and read as a pair", () => {
  // Never moving the stop to break-even and moving it back off break-even are
  // different errors, so one tag cannot stand in for the other. Both are
  // one-count mistakes, so the frequency order (20261124-0931) left them
  // adjacent.
  assert.ok(isChoice("mistake", "no_move_to_be"))
  assert.ok(isChoice("mistake", "moved_sl_away_from_be"))
  assert.equal(choiceLabel("no_move_to_be"), "Did not move to break-even")
  assert.equal(choiceLabel("moved_sl_away_from_be"), "Moved SL away from break-even")
  // They sit next to each other so the dropdown reads as one pair.
  assert.equal(
    MISTAKES.indexOf("moved_sl_away_from_be"),
    MISTAKES.indexOf("no_move_to_be") + 1
  )
})

test("the list is ordered by how often each mistake actually happens", () => {
  // 20261124-0931: the checkboxes used to read as curated groups, with the most
  // common mistakes buried mid-list. The live DB (67 journalled trades at the
  // time) says chased_price happens ~3x more than anything else, so the list is
  // now frequency-ordered — descending, ties keeping their previous relative
  // order. The counts that produced the order are pinned here so a later
  // reorder is a conscious act, not an accident.
  assert.deepEqual([...MISTAKES], [
    "chased_price",              // 45
    "rushed_no_setup",           // 28
    "entered_against_liquidity", // 17
    "rr_below_1_8",              // 16
    "over_2_losses_today",       // 10
    "decided_while_tired",       // 7
    "added_to_loser",            // 3
    "no_displacement",           // 3
    "entry_outside_killzone",    // 3
    "no_stop",                   // 2
    "mixed_strategies",          // 2
    "traded_the_news",           // 2
    "no_move_to_be",             // 1
    "moved_sl_away_from_be",     // 1
    "moved_sl_away_from_initial",
    "no_partial_at_50",          // 1
  ])
})

test("moving the SL away from its initial position is its own mistake", () => {
  // Widening risk after entry is not the same failure as un-doing a move to
  // break-even: one never gave the trade a tighter floor, the other traded one
  // away. Its own tag, right beside its sibling so the three read as the
  // stop-management group.
  assert.ok(isChoice("mistake", "moved_sl_away_from_initial"))
  assert.equal(
    choiceLabel("moved_sl_away_from_initial"),
    "Moved SL away from initial position (increased risk)"
  )
  assert.equal(
    MISTAKES.indexOf("moved_sl_away_from_initial"),
    MISTAKES.indexOf("moved_sl_away_from_be") + 1
  )
  // A row carrying only the new tag round-trips through its text column.
  assert.equal(serializeChoices(["moved_sl_away_from_initial"]), "moved_sl_away_from_initial")
  assert.deepEqual(parseChoices("mistake", "moved_sl_away_from_initial"), [
    "moved_sl_away_from_initial",
  ])
})

test("the emotion list carries greed alongside thrill", () => {
  assert.deepEqual(EMOTIONS, [
    "calm", "confident", "unsure", "fear", "boredom", "thrill", "greed", "anger",
  ])
})

test("isChoice only accepts a field's own options", () => {
  assert.deepEqual([...CHOICE_FIELDS].sort(), [
    "emotion", "entryOrder", "exitReason", "killzone", "mistake", "signals",
    "strategy", "timeframe", "trend",
  ])
  assert.ok(isChoice("emotion", "greed"))
  assert.ok(isChoice("strategy", "orderflow"))
  // A value that is valid for another field is still wrong for this one.
  assert.equal(isChoice("strategy", "greed"), false)
  assert.equal(isChoice("emotion", "orderflow"), false)
  for (const bad of ["", null, undefined, 1, "GREED"]) {
    assert.equal(isChoice("emotion", bad), false, `${String(bad)} should be rejected`)
  }
})

test("every option renders a label rather than a raw slug", () => {
  for (const field of CHOICE_FIELDS) {
    for (const option of CHOICES[field]) {
      const label = choiceLabel(option)
      assert.ok(label.length > 0, `${option} has no label`)
      assert.equal(label.includes("_"), false, `${option} label leaks an underscore`)
    }
  }
  assert.equal(choiceLabel("no_move_to_be"), "Did not move to break-even")
  assert.equal(choiceLabel("calm"), "Calm")
})

// ----------------------------------------------------------------------- R:R

test("R:R is reward over risk from the planned levels", () => {
  // long: entry 100, tp1 120, sl 90 → 20 / 10
  assert.equal(computeRr(100, 120, 90), 2)
  // short: entry 100, tp1 80, sl 105 → 20 / 5. Direction must not matter.
  assert.equal(computeRr(100, 80, 105), 4)
})

test("R:R rounds to two decimals rather than leaking float noise", () => {
  // 1.8 exactly is the threshold the rr_below_1_8 tag talks about.
  assert.equal(computeRr(100, 118, 90), 1.8)
  assert.equal(computeRr(3, 4, 2.7), 3.33)
})

test("R:R is null when a level is missing or the stop sits on the entry", () => {
  assert.equal(computeRr(null, 120, 90), null)
  assert.equal(computeRr(100, null, 90), null)
  assert.equal(computeRr(100, 120, null), null)
  assert.equal(computeRr(undefined, undefined, undefined), null)
  // No distance to the stop means no risk to divide by.
  assert.equal(computeRr(100, 120, 100), null)
})

test("a trade's R:R is computed from its levels when the user set none", () => {
  const resolved = resolveTrade(trade({ id: "1", exchange: "OKX" }), {
    entry: 100, tp1: 120, sl: 90,
  })
  assert.equal(resolved.rr, 2)
  assert.equal(resolved.overridden.rr, false, "a computed R:R is not an override")
})

test("a hand-typed R:R wins over the computed one", () => {
  const resolved = resolveTrade(trade({ id: "1", exchange: "OKX" }), {
    entry: 100, tp1: 120, sl: 90, rr: 1.5,
  })
  assert.equal(resolved.rr, 1.5)
  assert.equal(resolved.overridden.rr, true)
})

test("clearing a hand-typed R:R hands the field back to the arithmetic", () => {
  const merged = mergeOverride({ entry: 100, tp1: 120, sl: 90, rr: 1.5 }, { rr: null })
  assert.equal(merged?.rr, undefined)
  assert.equal(resolveTrade(trade({ id: "1", exchange: "OKX" }), merged!).rr, 2)
})

// --------------------------------------------------------------- patch merge

test("a journal patch stores every field it carries", () => {
  const merged = mergeOverride({}, {
    strategy: "orderflow",
    timeframe: "15m",
    killzone: "london",
    entry: 100,
    tp1: 120,
    tp2: 140,
    sl: 90,
    riskPct: 1,
    rulesOK: true,
    exitReason: ["tp1"],
    mistake: ["chased_price"],
    emotion: ["greed"],
  })
  assert.deepEqual(merged, {
    strategy: "orderflow", timeframe: "15m", killzone: "london",
    entry: 100, tp1: 120, tp2: 140, sl: 90, riskPct: 1,
    rulesOK: true, exitReason: ["tp1"], mistake: ["chased_price"], emotion: ["greed"],
  })
})

test("rulesOK stores false rather than treating it as unset", () => {
  const merged = mergeOverride({}, { rulesOK: false })
  assert.deepEqual(merged, { rulesOK: false })
  assert.equal(resolveTrade(trade({ id: "1", exchange: "OKX" }), merged!).overridden.rulesOK, true)
})

test("a patch touching one field leaves the other thirteen alone", () => {
  const stored = { strategy: "macro", entry: 100, emotion: ["calm"], bias: "buy" as const }
  const merged = mergeOverride(stored, { emotion: ["fear"] })
  assert.deepEqual(merged, { strategy: "macro", entry: 100, emotion: ["fear"], bias: "buy" })
})

test("an invalid choice is dropped rather than stored", () => {
  assert.equal(mergeOverride({}, { emotion: ["furious"] }), null)
  assert.equal(mergeOverride({}, { strategy: "scalping" }), null)
  assert.equal(mergeOverride({}, { riskPct: 150 }), null, "riskPct is capped at 100")
})

test("clearing the last journal field returns null, the signal to delete the row", () => {
  assert.equal(mergeOverride({ emotion: ["calm"] }, { emotion: null }), null)
  assert.equal(mergeOverride({ rulesOK: false }, { rulesOK: null }), null)
  // Bias alone still counts as content — it has its own column in the table.
  assert.deepEqual(
    mergeOverride({ bias: "buy", emotion: ["calm"] }, { emotion: null }),
    { bias: "buy" }
  )
})

// ------------------------------------------------------- multi-select fields

test("a multi-select field stores every tag the user ticked", () => {
  // THE point of the feature: a position can scale out at TP1 and then get
  // stopped out of the runner, and one bad trade is rarely bad in one way.
  const merged = mergeOverride({}, {
    exitReason: ["tp1", "sl"],
    mistake: ["no_stop", "chased_price"],
    emotion: ["fear", "greed"],
  })
  assert.deepEqual(merged, {
    exitReason: ["tp1", "sl"],
    mistake: ["chased_price", "no_stop"],
    emotion: ["fear", "greed"],
  })
})

test("exactly four fields are multi-select and the other five are not", () => {
  assert.deepEqual([...MULTI_CHOICE_FIELDS], [
    "signals", "exitReason", "mistake", "emotion",
  ])
  assert.deepEqual([...SINGLE_CHOICE_FIELDS], [
    "strategy", "timeframe", "killzone", "trend", "entryOrder",
  ])
  // Together they still account for every choice field, or a field would slip
  // through both the API validator and the form untouched.
  assert.deepEqual(
    [...SINGLE_CHOICE_FIELDS, ...MULTI_CHOICE_FIELDS].sort(),
    [...CHOICE_FIELDS].sort()
  )
})

test("a selection is stored in vocabulary order however it was ticked", () => {
  // Click order is not information. Canonicalising means the same set of tags
  // always serializes to the same string, so a re-save that changed nothing
  // does not read as an edit.
  assert.deepEqual(normalizeChoices("mistake", ["no_stop", "chased_price"]), [
    "chased_price", "no_stop",
  ])
  assert.deepEqual(
    mergeOverride({}, { exitReason: ["sl", "tp1"] })?.exitReason,
    ["tp1", "sl"]
  )
})

test("a repeated tag is stored once", () => {
  assert.deepEqual(normalizeChoices("emotion", ["fear", "fear", "calm"]), ["calm", "fear"])
  // The API is stricter than storage: a repeat there is a caller bug, not
  // something to quietly tidy up.
  assert.equal(isChoiceList("emotion", ["fear", "fear"]), false)
})

test("an unticked multi-select field clears, exactly as null does", () => {
  // The row-delete signal depends on this: an empty array left in the override
  // would count as content and the table's empty_chk would accept a row the UI
  // renders as blank.
  assert.equal(mergeOverride({ mistake: ["no_stop"] }, { mistake: [] }), null)
  assert.equal(mergeOverride({ mistake: ["no_stop"] }, { mistake: null }), null)
  assert.deepEqual(
    mergeOverride({ bias: "buy", mistake: ["no_stop"] }, { mistake: [] }),
    { bias: "buy" }
  )
})

test("an empty selection never counts as a field the user set", () => {
  // resolveTrade marks a field overridden with `!== undefined`, so storing []
  // would light up the UI's "you set this" marker for an empty list.
  const resolved = resolveTrade(trade({ id: "1", exchange: "OKX" }), {
    ...(mergeOverride({}, { mistake: [], emotion: ["calm"] }) ?? {}),
  })
  assert.equal(resolved.overridden.mistake, false)
  assert.equal(resolved.overridden.emotion, true)
})

test("one bad tag drops at storage but is refused at the API boundary", () => {
  // Storage is forgiving so a row written outside the app cannot break a page;
  // isChoiceList is strict so a buggy caller gets a 400 rather than a silently
  // narrowed selection.
  assert.deepEqual(mergeOverride({}, { mistake: ["no_stop", "typo"] })?.mistake, ["no_stop"])
  assert.equal(isChoiceList("mistake", ["no_stop", "typo"]), false)
  assert.equal(isChoiceList("mistake", []), false, "an empty list is not a selection")
  assert.equal(isChoiceList("mistake", "no_stop"), false, "a bare string is not a list")
  assert.ok(isChoiceList("mistake", ["no_stop", "chased_price"]))
})

test("no vocabulary slug contains the delimiter that joins them", () => {
  // The whole '|'-joined storage format rests on this.
  assert.equal(CHOICE_DELIMITER, "|")
  for (const field of CHOICE_FIELDS) {
    for (const option of CHOICES[field]) {
      assert.equal(
        option.includes(CHOICE_DELIMITER), false,
        `${option} contains the delimiter and would split into two tags`
      )
    }
  }
})

test("a selection survives the round trip through its text column", () => {
  const stored = serializeChoices(["tp1", "sl"])
  assert.equal(stored, "tp1|sl")
  assert.deepEqual(parseChoices("exitReason", stored), ["tp1", "sl"])
  // Nothing selected is stored as NULL, not as an empty string.
  assert.equal(serializeChoices([]), null)
  assert.deepEqual(parseChoices("exitReason", null), [])
  assert.deepEqual(parseChoices("exitReason", ""), [])
})

test("a row written before the field went multi-select still reads", () => {
  // Every existing row holds a bare slug. It is the one-tag list it always was,
  // which is why this change needed no backfill.
  assert.deepEqual(parseChoices("exitReason", "sl"), ["sl"])
  assert.deepEqual(parseChoices("mistake", "chased_price"), ["chased_price"])
  assert.deepEqual(parseChoices("emotion", "greed"), ["greed"])
  // Including the tag that was removed: it drops, rather than reaching the UI
  // as an option that no longer exists.
  assert.deepEqual(parseChoices("mistake", "none"), [])
  assert.deepEqual(parseChoices("mistake", "none|chased_price"), ["chased_price"])
})

test("a selection reads as a sentence, not as slugs", () => {
  assert.equal(
    choiceListLabel(["no_stop", "chased_price"]),
    "No stop loss, Chased price"
  )
  assert.equal(choiceListLabel([]), "")
})

// ---------------------------------------------------------------------- csv

test("the csv carries every journal field", () => {
  for (const column of [
    "strategy", "timeframe", "killzone", "trend", "signals", "entry", "tp1",
    "tp2", "sl", "riskPct", "rr", "rulesOK", "exitReason", "mistake", "emotion",
  ]) {
    assert.ok(EXPORT_COLUMNS.includes(column as never), `${column} missing from the export`)
  }
})

test("the csv exports a journal entry, including the computed R:R", () => {
  const [header, csvRow] = parseCsv(
    buildTradesCsv([trade({ id: "1", exchange: "OKX" })], {
      "OKX|1": {
        strategy: "pa", timeframe: "1h", killzone: "nyam",
        entry: 100, tp1: 120, tp2: 140, sl: 90, riskPct: 1.5,
        rulesOK: false, exitReason: ["be"], mistake: ["chased_price"], emotion: ["greed"],
      },
    })
  )
  const col = (name: string) => csvRow[header.indexOf(name)]
  assert.equal(col("strategy"), "pa")
  assert.equal(col("timeframe"), "1h")
  assert.equal(col("killzone"), "nyam")
  assert.equal(col("entry"), "100")
  assert.equal(col("tp1"), "120")
  assert.equal(col("tp2"), "140")
  assert.equal(col("sl"), "90")
  assert.equal(col("riskPct"), "1.5")
  assert.equal(col("rr"), "2", "the computed R:R should be exported")
  assert.equal(col("rulesOK"), "no")
  assert.equal(col("exitReason"), "be")
  assert.equal(col("mistake"), "chased_price")
  assert.equal(col("emotion"), "greed")
})

test("the csv writes a multi-tag field into one pipe-joined cell", () => {
  const [header, csvRow] = parseCsv(
    buildTradesCsv([trade({ id: "1", exchange: "OKX" })], {
      "OKX|1": {
        exitReason: ["tp1", "sl"],
        mistake: ["no_stop", "chased_price"],
        emotion: ["fear", "greed"],
      },
    })
  )
  const col = (name: string) => csvRow[header.indexOf(name)]
  assert.equal(col("exitReason"), "tp1|sl")
  assert.equal(col("mistake"), "no_stop|chased_price")
  assert.equal(col("emotion"), "fear|greed")
})

test("a multi-tag cell needs no csv quoting", () => {
  // The point of choosing '|' over ',': the export is meant to paste into a
  // spreadsheet or an LLM without anything having to unpick quoting first.
  const csv = buildTradesCsv([trade({ id: "1", exchange: "OKX" })], {
    "OKX|1": { mistake: ["no_stop", "chased_price", "traded_the_news"] },
  })
  assert.ok(csv.includes("no_stop|chased_price|traded_the_news"), csv)
  assert.equal(csv.includes('"'), false, "a pipe-joined cell should not be quoted")
  // Still exactly one header row and one record.
  assert.equal(csv.trimEnd().split("\r\n").length, 2)
})

test("an unset multi-tag field exports blank, not an empty list", () => {
  const [header, csvRow] = parseCsv(buildTradesCsv([trade({ id: "1", exchange: "OKX" })]))
  for (const name of ["exitReason", "mistake", "emotion"]) {
    assert.equal(csvRow[header.indexOf(name)], "", `${name} should export blank`)
  }
})

test("rulesOK exports blank when unset, not 'no'", () => {
  const [header, csvRow] = parseCsv(buildTradesCsv([trade({ id: "1", exchange: "OKX" })]))
  assert.equal(csvRow[header.indexOf("rulesOK")], "")
})

// ------------------------------------------------------- signals and trend

test("signals is multi-valued and trend is not", () => {
  // The whole point of the pair: a setup is a confluence, so several signals go
  // in at once, while an entry is either with the trend or against it.
  assert.ok(MULTI_CHOICE_FIELDS.includes("signals"))
  assert.ok(SINGLE_CHOICE_FIELDS.includes("trend"))
  assert.equal(MULTI_CHOICE_FIELDS.includes("trend" as never), false)
  assert.equal(SINGLE_CHOICE_FIELDS.includes("signals" as never), false)
})

test("the signal vocabulary is the ten the chart actually shows", () => {
  assert.deepEqual([...SIGNALS], [
    "at_level", "ask1_5", "ask5", "delta1_5", "delta5", "diff_channel",
    "diff_crossing", "sweep", "rsi", "economist",
  ])
  for (const signal of SIGNALS) assert.ok(isChoice("signals", signal), signal)
  // A value from another field is still wrong here.
  assert.equal(isChoice("signals", "greed"), false)
  assert.equal(isChoice("signals", "with_trend"), false)
})

test("the retired `poi` slug is gone, renamed to `at_level`", () => {
  // The rename the migration 20260920000001 exists for. `poi` is no longer a
  // signal, so a row still carrying it would be dropped on read — which is
  // exactly why the tag had to be rewritten in the database rather than only
  // relabelled here.
  assert.equal(isChoice("signals", "poi"), false)
  assert.deepEqual(normalizeChoices("signals", ["poi", "sweep"]), ["sweep"])
  assert.deepEqual(parseChoices("signals", "poi|sweep"), ["sweep"])

  // And what the checkbox now reads, in the app and in the export's own
  // vocabulary: a human label, a slug-shaped stored value.
  assert.ok(isChoice("signals", "at_level"))
  assert.equal(choiceLabel("at_level"), "At level")
  assert.equal(choiceLabel("poi"), "Poi", "no stale label survives for the old slug")
})

test("trend takes exactly two answers", () => {
  assert.deepEqual([...TRENDS], ["with_trend", "against_trend"])
  assert.ok(isChoice("trend", "with_trend"))
  assert.ok(isChoice("trend", "against_trend"))
  assert.equal(isChoice("trend", "sideways"), false)
  assert.equal(isChoice("trend", "at_level"), false)
})

test("a confluence of signals round-trips through its one column", () => {
  // Stored canonically — vocabulary order, not the order they were ticked.
  const stored = serializeChoices(normalizeChoices("signals", ["sweep", "at_level", "delta5"]))
  assert.equal(stored, "at_level|delta5|sweep")
  assert.deepEqual(parseChoices("signals", stored), ["at_level", "delta5", "sweep"])
})

test("a signals-only journal entry is a real entry", () => {
  // This is what the rebuilt empty_chk exists for: logging the setup and leaving
  // the review for later must not come back as "nothing recorded".
  const merged = mergeOverride({}, { signals: ["at_level", "sweep"] })
  assert.deepEqual(merged, { signals: ["at_level", "sweep"] })

  const trendOnly = mergeOverride({}, { trend: "against_trend" })
  assert.deepEqual(trendOnly, { trend: "against_trend" })
})

test("clearing the last signal still empties the whole entry", () => {
  // The delete-the-row signal has to keep working now that two more fields can
  // be the last one standing.
  assert.equal(mergeOverride({ signals: ["at_level"] }, { signals: [] }), null)
  assert.equal(mergeOverride({ signals: ["at_level"] }, { signals: null }), null)
  assert.equal(mergeOverride({ trend: "with_trend" }, { trend: null }), null)
})

test("an unknown signal is dropped rather than stored", () => {
  const merged = mergeOverride({}, { signals: ["at_level", "not_a_signal", "sweep"] })
  assert.deepEqual(merged, { signals: ["at_level", "sweep"] })
  // Nothing usable at all clears the field, exactly as a bad single choice does.
  assert.equal(mergeOverride({}, { signals: ["not_a_signal"] }), null)
  assert.equal(mergeOverride({}, { trend: "sideways" }), null)
})

test("the csv carries the confluence and the trend", () => {
  const [header, csvRow] = parseCsv(
    buildTradesCsv([trade({ id: "1", exchange: "OKX" })], {
      "OKX|1": { signals: ["at_level", "sweep"], trend: "against_trend" },
    })
  )
  const col = (name: string) => csvRow[header.indexOf(name)]
  assert.equal(col("signals"), "at_level|sweep")
  assert.equal(col("trend"), "against_trend")
  // The plan columns stay adjacent, so a row reads in the order it was thought
  // through rather than in the order the fields were added to the app.
  assert.equal(header.indexOf("trend"), header.indexOf("killzone") + 1)
  assert.equal(header.indexOf("signals"), header.indexOf("trend") + 1)
})

// ---------------------------------------- ASK / Delta thresholds, entry order

test("delta is split into two thresholds and ASK gains a 1.5", () => {
  for (const signal of ["ask1_5", "ask5", "delta1_5", "delta5"]) {
    assert.ok(isChoice("signals", signal), signal)
  }
  assert.equal(choiceLabel("ask1_5"), "ASK1.5")
  assert.equal(choiceLabel("delta1_5"), "Delta 1.5")
  assert.equal(choiceLabel("delta5"), "Delta 5")
})

test("the retired `delta` slug is gone — 20260929000002 renamed it to `delta5`", () => {
  // Same shape as poi → at_level: an unmigrated row would lose the tag on read.
  assert.equal(isChoice("signals", "delta"), false)
  assert.deepEqual(parseChoices("signals", "at_level|delta|sweep"), ["at_level", "sweep"])
  // The migrated row keeps its position — delta5 took delta's slot — so a
  // re-save of it is a no-op rather than a reorder.
  const migrated = "at_level|delta5|sweep"
  assert.equal(serializeChoices(parseChoices("signals", migrated)), migrated)
})

test("both ASK and both Delta thresholds can be ticked together", () => {
  const merged = mergeOverride({}, { signals: ["delta5", "ask1_5", "delta1_5", "ask5"] })
  assert.deepEqual(merged, { signals: ["ask1_5", "ask5", "delta1_5", "delta5"] })
})

// ---------------------------------------- RSI and The Economist (2026-12-23)

test("rsi and economist are signals, appended after the orderflow eight", () => {
  // A suffix rather than a slot in the middle. The list doubles as the
  // canonical storage order, and a suffix keeps each of the eight at the index
  // it had — so nothing written under the old vocabulary re-serializes
  // differently, which "no selection stored before 2026-12-23 moves" pins.
  assert.deepEqual(
    [...SIGNALS].slice(0, 8),
    ["at_level", "ask1_5", "ask5", "delta1_5", "delta5", "diff_channel", "diff_crossing", "sweep"]
  )
  assert.deepEqual([...SIGNALS].slice(8), ["rsi", "economist"])
  assert.equal(SIGNALS.length, 10)
})

test("both read as themselves, not as their slugs", () => {
  // Neither survives the title-case fallback: "Rsi" is not the indicator's
  // name, and "Economist" drops the "The".
  assert.equal(choiceLabel("rsi"), "RSI")
  assert.equal(choiceLabel("economist"), "The Economist")
})

test("the two round-trip through the column, in vocabulary order", () => {
  // Ticked against the vocabulary's order to show the stored form ignores it.
  const merged = mergeOverride({}, { signals: ["economist", "sweep", "rsi"] })?.signals
  assert.deepEqual(merged, ["sweep", "rsi", "economist"])
  const stored = serializeChoices(merged ?? [])
  assert.equal(stored, "sweep|rsi|economist")
  assert.deepEqual(parseChoices("signals", stored), ["sweep", "rsi", "economist"])
  // The strict side of the boundary: the real slugs are accepted, and the
  // obvious wrong guesses — the slug with its article, the label, a repeat —
  // are refused whole rather than quietly narrowed.
  assert.ok(isChoiceList("signals", ["rsi", "economist"]))
  for (const bad of [["rsi", "the_economist"], ["RSI"], ["The Economist"], ["rsi", "rsi"]]) {
    assert.equal(isChoiceList("signals", bad), false, `signals accepted ${JSON.stringify(bad)}`)
  }
})

test("an entry of only the new signals is a real entry, and clears like any other", () => {
  assert.deepEqual(mergeOverride({}, { signals: ["rsi", "economist"] }), {
    signals: ["rsi", "economist"],
  })
  // Unticking one leaves the other.
  assert.deepEqual(
    mergeOverride({ signals: ["rsi", "economist"] }, { signals: ["economist"] }),
    { signals: ["economist"] }
  )
  // Unticking the last one empties the entry — the delete-the-row signal.
  assert.equal(mergeOverride({ signals: ["rsi", "economist"] }, { signals: [] }), null)
  assert.equal(mergeOverride({ signals: ["rsi"] }, { signals: null }), null)
})

test("no selection stored before 2026-12-23 moves", () => {
  // The regression the suffix buys: every row written under the eight-tag
  // vocabulary re-serializes byte-identical, so a re-save that changed nothing
  // is still a no-op in a CSV diff.
  for (const stored of [
    "sweep",
    "at_level|ask1_5|delta5|sweep",
    "ask1_5|ask5|delta1_5|delta5|diff_channel|diff_crossing",
    "at_level|ask1_5|ask5|delta1_5|delta5|diff_channel|diff_crossing|sweep",
  ]) {
    assert.equal(serializeChoices(parseChoices("signals", stored)), stored, stored)
  }
})

test("the csv carries the new signals under their slugs, not their labels", () => {
  // Through mergeOverride, as the API stores it. The export writes whatever
  // list it is handed and does not re-order it: the order is canonical only
  // because everything that stores a selection normalizes it first.
  const stored = mergeOverride({}, { signals: ["economist", "rsi", "at_level"] }) ?? {}
  const [header, csvRow] = parseCsv(
    buildTradesCsv([trade({ id: "1", exchange: "OKX" })], { "OKX|1": stored })
  )
  assert.equal(csvRow[header.indexOf("signals")], "at_level|rsi|economist")
  // One cell, one column: nothing in either new tag needs quoting.
  assert.equal(csvRow.length, header.length)
  assert.equal(csvRow.includes("The Economist"), false)
})

test("entry order takes exactly limit or market, one of them", () => {
  assert.deepEqual([...ENTRY_ORDERS], ["limit", "market"])
  assert.deepEqual(CHOICES.entryOrder, ENTRY_ORDERS)
  assert.ok(isChoice("entryOrder", "limit"))
  assert.ok(isChoice("entryOrder", "market"))
  for (const bad of ["stop", "LIMIT", "", null, ["limit"]]) {
    assert.equal(isChoice("entryOrder", bad), false, `${String(bad)} should be rejected`)
  }
  assert.equal(choiceLabel("limit"), "Limit")
  assert.equal(choiceLabel("market"), "Market")
})

test("an entry-order-only journal is a real entry, and clearing it empties the row", () => {
  assert.deepEqual(mergeOverride({}, { entryOrder: "market" }), { entryOrder: "market" })
  assert.equal(mergeOverride({ entryOrder: "market" }, { entryOrder: null }), null)
  assert.equal(mergeOverride({}, { entryOrder: "stop" }), null, "an unknown order type is dropped")
  // Setting it leaves the rest of the journal alone.
  assert.deepEqual(
    mergeOverride({ strategy: "pa", signals: ["sweep"] }, { entryOrder: "limit" }),
    { strategy: "pa", signals: ["sweep"], entryOrder: "limit" }
  )
})

test("entry order is marked as the user's own on the resolved trade", () => {
  const t = resolveTrade(trade({ id: "1", exchange: "OKX" }), { entryOrder: "limit" })
  assert.equal(t.overridden.entryOrder, true)
  assert.equal(resolveTrade(trade({ id: "1", exchange: "OKX" }), {}).overridden.entryOrder, false)
})

test("the csv carries entry order beside the signals", () => {
  const [header, csvRow] = parseCsv(
    buildTradesCsv([trade({ id: "1", exchange: "OKX" })], {
      "OKX|1": { signals: ["ask1_5", "delta5"], entryOrder: "limit" },
    })
  )
  const col = (name: string) => csvRow[header.indexOf(name)]
  assert.equal(col("entryOrder"), "limit")
  assert.equal(col("signals"), "ask1_5|delta5")
  assert.equal(header.indexOf("entryOrder"), header.indexOf("signals") + 1)
})

// ------------------------------------------------------------------- notes

test("a note is stored trimmed, and a notes-only entry is a real entry", () => {
  assert.deepEqual(mergeOverride({}, { notes: "  held the retest  " }), { notes: "held the retest" })
  const t = resolveTrade(trade({ id: "1", exchange: "OKX" }), { notes: "x" })
  assert.equal(t.overridden.notes, true)
})

test("a blank note clears, and clearing the last field still empties the row", () => {
  // The row-delete signal: a whitespace-only note is not content.
  assert.equal(mergeOverride({ notes: "x" }, { notes: "   \n " }), null)
  assert.equal(mergeOverride({ notes: "x" }, { notes: null }), null)
  assert.deepEqual(mergeOverride({ notes: "x", strategy: "pa" }, { notes: "" }), { strategy: "pa" })
})

test("saving the rest of the journal leaves the note alone", () => {
  const stored = { notes: "multi\nline, \"quoted\"", strategy: "pa" }
  assert.deepEqual(
    mergeOverride(stored, { strategy: "macro" }),
    { notes: "multi\nline, \"quoted\"", strategy: "macro" }
  )
})

test("an over-long note is bounded at MAX_NOTES_LENGTH, and a merged legacy note fits", () => {
  const merged = mergeOverride({}, { notes: "a".repeat(MAX_NOTES_LENGTH + 50) })
  assert.equal(merged?.notes?.length, MAX_NOTES_LENGTH)
  // 20260929000001 folds up to three 4000-char notes plus labels into one.
  const legacy = ["Before:", "During:", "After:"].map((l) => `${l}\n${"x".repeat(4000)}`).join("\n\n")
  assert.ok(legacy.length <= MAX_NOTES_LENGTH, `${legacy.length} > ${MAX_NOTES_LENGTH}`)
  assert.equal(normalizeNotes(legacy), legacy)
})

test("normalizeNotes only accepts non-blank strings", () => {
  for (const bad of [null, undefined, 1, {}, "", "   "]) {
    assert.equal(normalizeNotes(bad), null, String(bad))
  }
})
