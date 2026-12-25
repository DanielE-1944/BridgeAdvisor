/* BridgeAdvisor AI: the rules, the bidding and the advice, the same as in the Android app.
   Hands: 0=N 1=E 2=S 3=W. Suits: 0=S 1=H 2=D 3=C, 4=NT. Holdings are bit masks, bit r (2..14). */
(function () {
  'use strict';
  const RANKS = 'AKQJT98765432', NT = 4, FULL = 0x7FFC;
  const bits = m => { let n = 0; for (; m; m &= m - 1) n++; return n; };
  const hcp = m => { let p = 0; for (let r = 11; r <= 14; r++) if (m & (1 << r)) p += r - 10; return p; };
  const count = suits => suits.reduce((n, m) => n + bits(m), 0);
  const jRandom = { nextInt: n => Math.floor(Math.random() * n) };
  const shuffle = (a, n, random) => {
    for (let i = n - 1; i > 0; i--) { const j = random.nextInt(i + 1), c = a[i]; a[i] = a[j]; a[j] = c; }
  };

  /* ------------------------------------------------ Deal: 16 texts, hand * 4 + suit */
  const Deal = {
    normalize(raw) {
      const at = c => { const i = RANKS.indexOf(c); return i < 0 ? 100 : i; };
      return [...raw.toUpperCase().replace(/10/g, 'T').replace(/[\s,\-]/g, '')].sort((a, b) => at(a) - at(b)).join('');
    },
    /** null when the deal can be solved, or what is wrong with it. */
    validate(d) {
      const seen = {};
      for (let h = 0; h < 4; h++) {
        let n = 0;
        for (let s = 0; s < 4; s++)
          for (const card of d[h * 4 + s]) {
            if (!RANKS.includes(card)) return { type: 'char', hand: h, suit: s, card };
            if (seen[s + card]) return { type: 'duplicate', hand: h, suit: s, card };
            seen[s + card] = true;
            n++;
          }
        if (n !== 13) return { type: 'count', hand: h, count: n };
      }
      return null;
    },
    toPbn: d => 'N:' + [0, 1, 2, 3].map(h => d.slice(h * 4, h * 4 + 4).join('.')).join(' '),
    random() {
      const deck = Array.from({ length: 52 }, (_, i) => i), d = Array(16).fill('');
      shuffle(deck, 52, jRandom);
      deck.forEach((card, i) => { d[Math.floor(i / 13) * 4 + Math.floor(card / 13)] += RANKS[card % 13]; });
      return d.map(Deal.normalize);
    },
    hcp: (d, h) => [...d.slice(h * 4, h * 4 + 4).join('')].reduce((p, c) => p + ('AKQJ'.includes(c) ? 4 - 'AKQJ'.indexOf(c) : 0), 0)
  };

  /* ------------------------------------------------ PlayEngine: 13 tricks, all hands play perfectly */
  class PlayEngine {
    constructor(deal, trump, solver) {
      this.trump = trump; this.solver = solver; this.cache = new Map(); this.tSuit = [0, 0, 0, 0]; this.tRank = [0, 0, 0, 0];
      this.cards = [0, 1, 2, 3].map(h => [0, 1, 2, 3].map(s => [...deal[h * 4 + s]].reduce((m, c) => m | (1 << (14 - RANKS.indexOf(c))), 0)));
    }
    /** One trick at a time, so that the page can show it at once. */
    *play(declarer) {
      let leader = (declarer + 1) % 4, ns = 0;
      for (let i = 0; i < 13; i++) {
        const t = this.playTrick(leader);
        if (t.winner % 2 === 0) ns++;
        t.nsTotal = ns; t.ewTotal = i + 1 - ns;
        leader = t.winner;
        this.cache.clear();
        yield t;
      }
    }
    playTrick(leader) {
      const t = { leader, suit: [0, 0, 0, 0], rank: [0, 0, 0, 0] }, left = this.cardsLeft(leader);
      let lead = null, nsValue;                       // tricks N-S take from here to the end
      if (left === 1) {
        lead = this.candidates(leader, 0)[0];
        nsValue = -1;                                 // every card is forced
      } else {
        const res = this.solve(leader);
        let best = -1;
        for (let i = 0; i < res.length; i += 3) best = Math.max(best, res[i + 2]);
        for (let i = 0; i < res.length; i += 3) {
          if (res[i + 2] !== best) continue;
          const c = [res[i], res[i + 1]];
          if (!lead || this.isBetterChoice(leader, c, lead)) lead = c;
        }
        nsValue = leader % 2 === 0 ? best : left - best;
      }
      this.put(leader, 0, lead);
      t.suit[leader] = lead[0]; t.rank[leader] = lead[1];
      for (let n = 1; n < 4; n++) {
        const hand = (leader + n) % 4, list = this.candidates(hand, n);
        let choice = list[list.length - 1];
        // the lowest card that keeps the double dummy result; the last one needs no check
        for (let i = 0; i < list.length - 1; i++) {
          this.put(hand, n, list[i]);
          const keeps = hand % 2 === 0 ? this.nsCanTake(leader, n + 1, nsValue) : !this.nsCanTake(leader, n + 1, nsValue + 1);
          this.takeBack(hand, n);
          if (keeps) { choice = list[i]; break; }
        }
        this.put(hand, n, choice);
        t.suit[hand] = choice[0]; t.rank[hand] = choice[1];
      }
      t.winner = (leader + this.winningIndex(4)) % 4;
      return t;
    }
    /** Can N-S take at least "need" more tricks when n cards of this trick have been played? */
    nsCanTake(leader, n, need) {
      if (need <= 0) return true;
      if (n === 4) {
        const winner = (leader + this.winningIndex(4)) % 4, rest = need - (winner % 2 === 0 ? 1 : 0), left = this.cardsLeft(leader);
        if (rest <= 0) return true;
        if (rest > left) return false;
        return this.nsTricks(winner) >= rest;
      }
      const hand = (leader + n) % 4, ns = hand % 2 === 0;
      for (const c of this.candidates(hand, n)) {
        this.put(hand, n, c);
        const ok = this.nsCanTake(leader, n + 1, need);
        this.takeBack(hand, n);
        if (ok === ns) return ns;
      }
      return !ns;
    }
    nsTricks(leader) {
      const key = leader + this.toPbn(), known = this.cache.get(key);
      if (known !== undefined) return known;
      const left = this.cardsLeft(leader);
      let value;
      if (left === 1) value = this.lastTrick(leader);
      else {
        const res = this.solve(leader);
        let best = 0;
        for (let i = 0; i < res.length; i += 3) best = Math.max(best, res[i + 2]);
        value = leader % 2 === 0 ? best : left - best;
      }
      this.cache.set(key, value);
      return value;
    }
    solve(leader) {
      const res = this.solver.solveLeads(this.toPbn(), this.trump, leader);
      // DDS may skip the search when there is only one sensible lead (score is negative then)
      if (res.length >= 3 && res[2] < 0) {
        const score = this.searchForcedLead(leader, [res[0], res[1]]);
        for (let i = 2; i < res.length; i += 3) res[i] = score;
      }
      return res;
    }
    searchForcedLead(leader, lead) {
      const suit = this.tSuit.slice(), rank = this.tRank.slice(), left = this.cardsLeft(leader);
      this.put(leader, 0, lead);
      let ns = 0;
      while (ns < left && this.nsCanTake(leader, 1, ns + 1)) ns++;
      this.takeBack(leader, 0);
      this.tSuit = suit; this.tRank = rank;
      return leader % 2 === 0 ? ns : left - ns;
    }
    lastTrick(leader) {
      let bestHand = leader, bestSuit = -1, bestRank = 0;
      for (let n = 0; n < 4; n++) {
        const h = (leader + n) % 4;
        for (let s = 0; s < 4; s++) {
          if (!this.cards[h][s]) continue;
          const r = 31 - Math.clz32(this.cards[h][s]);
          if (bestSuit < 0 || this.beats(s, r, bestSuit, bestRank)) { bestHand = h; bestSuit = s; bestRank = r; }
        }
      }
      return bestHand % 2 === 0 ? 1 : 0;
    }
    toPbn() {
      return 'N:' + this.cards.map(h => h.map(m => { let t = ''; for (let r = 14; r >= 2; r--) if (m & (1 << r)) t += RANKS[14 - r]; return t; }).join('.')).join(' ');
    }
    /** Legal cards of a hand, lowest first. Of touching (equal) cards only the lowest is kept. */
    candidates(hand, n) {
      const { cards, tSuit, tRank } = this, follow = n > 0 && cards[hand][tSuit[0]] !== 0, list = [];
      for (let s = 0; s < 4; s++) {
        if (follow && s !== tSuit[0]) continue;
        let others = 0, touching = false;
        for (let h = 0; h < 4; h++) if (h !== hand) others |= cards[h][s];
        for (let i = 0; i < n; i++) if (tSuit[i] === s) others |= 1 << tRank[i];
        for (let r = 2; r <= 14; r++) {
          const bit = 1 << r;
          if (others & bit) touching = false;
          if (cards[hand][s] & bit) { if (!touching) list.push([s, r]); touching = true; }
        }
      }
      return list.sort((a, b) => this.isBetterChoice(hand, a, b) ? -1 : this.isBetterChoice(hand, b, a) ? 1 : 0);
    }
    /** Between equally good cards: keep trumps, then play the lowest, then the longest suit. */
    isBetterChoice(hand, a, b) {
      const ta = a[0] === this.trump, tb = b[0] === this.trump;
      if (ta !== tb) return tb;
      if (a[1] !== b[1]) return a[1] < b[1];
      const la = bits(this.cards[hand][a[0]]), lb = bits(this.cards[hand][b[0]]);
      return la !== lb ? la > lb : a[0] < b[0];
    }
    put(hand, n, card) { this.tSuit[n] = card[0]; this.tRank[n] = card[1]; this.cards[hand][card[0]] &= ~(1 << card[1]); }
    takeBack(hand, n) { this.cards[hand][this.tSuit[n]] |= 1 << this.tRank[n]; }
    winningIndex(n) {
      let best = 0;
      for (let i = 1; i < n; i++) if (this.beats(this.tSuit[i], this.tRank[i], this.tSuit[best], this.tRank[best])) best = i;
      return best;
    }
    beats(suit, rank, bestSuit, bestRank) { return suit === bestSuit ? rank > bestRank : this.trump !== NT && suit === this.trump; }
    cardsLeft(hand) { return count(this.cards[hand]); }
  }

  /* ------------------------------------------------ Hints: what the bidding tells about a hidden hand */
  class Hints {
    constructor(a) {
      const [low = 0, high = 37, ...len] = a || [];
      this.minHcp = low; this.maxHcp = high;
      this.minLen = len.length ? len.slice(0, 4) : [0, 0, 0, 0];
      this.maxLen = len.length ? len.slice(4, 8) : [13, 13, 13, 13];
    }
    isEmpty() { return this.minHcp <= 0 && this.maxHcp >= 37 && this.minLen.every(x => x <= 0) && this.maxLen.every(x => x >= 13); }
    toArray() { return [this.minHcp, this.maxHcp, ...this.minLen, ...this.maxLen]; }
    /** 0 = the hand fits, more = further away. */
    distance(suits) {
      let p = 0, d = 0;
      for (let s = 0; s < 4; s++) {
        const len = bits(suits[s]);
        p += hcp(suits[s]);
        d += 2 * (Math.max(0, this.minLen[s] - len) + Math.max(0, len - this.maxLen[s]));
      }
      return d + Math.max(0, this.minHcp - p) + Math.max(0, p - this.maxHcp);
    }
  }

  /* ------------------------------------------------ RealGame: only my cards and dummy are known */
  const newTrick = leader => ({ leader, count: 0, winner: -1, suit: [-1, -1, -1, -1], rank: [0, 0, 0, 0], nsTotal: 0, ewTotal: 0 });

  class RealGame {
    constructor(level, strain, declarer, me, myCards) {
      Object.assign(this, { level, strain, declarer, me, myCards: myCards.slice(), dummyCards: null, moves: [] });
      this.hints = [0, 1, 2, 3].map(() => new Hints());
      this.replay();
    }
    toState() {
      return [this.level, this.strain, this.declarer, this.me, ...this.myCards, this.dummyCards ? 1 : 0, ...(this.dummyCards || [0, 0, 0, 0]),
        ...this.hints.flatMap(h => h.toArray()), this.moves.length, ...this.moves.flat()];
    }
    static fromState(a) {
      if (!Array.isArray(a) || a.length < 54 || a.length !== 54 + 2 * a[53] || !a.every(Number.isInteger)) throw new Error('damaged game');
      const g = new RealGame(a[0], a[1], a[2], a[3], a.slice(4, 8));
      if (a[8] === 1) g.dummyCards = a.slice(9, 13);
      for (let h = 0; h < 4; h++) g.hints[h] = new Hints(a.slice(13 + h * 10, 23 + h * 10));
      for (let i = 54; i < a.length; i += 2) g.moves.push([a[i], a[i + 1]]);
      g.replay();
      return g;
    }
    dummy() { return (this.declarer + 2) % 4; }
    iAmDeclarer() { return this.me === this.declarer; }
    need() { return 6 + this.level; }
    phase() { return !this.moves.length ? 'lead' : !this.dummyCards ? 'dummy' : this.moves.length === 52 ? 'over' : 'play'; }
    toPlay() { return (this.current.leader + this.current.count) % 4; }
    isMine(hand) { return hand === this.me || (this.iAmDeclarer() && hand === this.dummy()); }
    isKnown(hand) { return hand === this.me || (hand === this.dummy() && !!this.dummyCards); }
    declarerTricks() { return this.declarer % 2 === 0 ? this.ns : this.ew; }
    defenceTricks() { return this.declarer % 2 === 0 ? this.ew : this.ns; }
    canUndo() { return this.moves.length > 0; }
    remaining(hand) { const from = hand === this.me ? this.myCards : this.dummyCards; return from.map((m, s) => m & ~this.played[hand][s]); }
    unseen() {
      return [0, 1, 2, 3].map(s => {
        let u = FULL & ~this.myCards[s];
        if (this.dummyCards) u &= ~this.dummyCards[s];
        for (let h = 0; h < 4; h++) u &= ~this.played[h][s];
        return u;
      });
    }
    cardsLeft(hand) { return 13 - count(this.played[hand]); }
    /** The cards the next hand may play, as far as we can know. */
    playable() {
      const hand = this.toPlay(), lead = this.current.count === 0 ? -1 : this.current.suit[this.current.leader];
      if (this.isKnown(hand)) {
        const p = this.remaining(hand);
        return lead >= 0 && p[lead] ? p.map((m, s) => s === lead ? m : 0) : p;
      }
      return this.unseen().map((m, s) => m && !this.isVoid[hand][s] && this.possible(hand, s, lead) ? m : 0);
    }
    /** Can the hidden cards still be divided if this hidden hand plays a card of this suit? */
    possible(hand, suit, lead) {
      if (!this.dummyCards) return true;
      let other = 0;
      while (other === hand || this.isKnown(other)) other++;
      const u = this.unseen();
      let forcedHand = 0, forcedOther = 0;
      for (let s = 0; s < 4; s++) {
        const n = bits(u[s]) - (s === suit ? 1 : 0);
        const handVoid = this.isVoid[hand][s] || (lead >= 0 && s === lead && suit !== lead), otherVoid = this.isVoid[other][s];
        if (n > 0 && handVoid && otherVoid) return false;
        if (handVoid) forcedOther += n;
        if (otherVoid) forcedHand += n;
      }
      return forcedHand <= this.cardsLeft(hand) - 1 && forcedOther <= this.cardsLeft(other);
    }
    setDummy(cards) { this.dummyCards = cards.slice(); }
    play(suit, rank) {
      if (!(this.playable()[suit] & (1 << rank))) throw new Error('card cannot be played');
      this.moves.push([suit, rank]);
      this.apply(suit, rank);
    }
    /** Takes back dummy's cards or the last card. */
    undo() {
      if (!this.moves.length) return;
      if (this.moves.length === 1 && this.dummyCards) { this.dummyCards = null; return; }
      this.moves.pop();
      this.replay();
    }
    replay() {
      this.played = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
      this.isVoid = [0, 1, 2, 3].map(() => [false, false, false, false]);
      this.tricks = [];
      this.ns = this.ew = 0;
      this.current = newTrick((this.declarer + 1) % 4);
      for (const m of this.moves) this.apply(m[0], m[1]);
    }
    apply(suit, rank) {
      const hand = this.toPlay(), c = this.current;
      if (c.count > 0 && suit !== c.suit[c.leader]) this.isVoid[hand][c.suit[c.leader]] = true;
      c.suit[hand] = suit; c.rank[hand] = rank; c.count++;
      this.played[hand][suit] |= 1 << rank;
      if (c.count < 4) return;
      let best = c.leader;
      for (let n = 1; n < 4; n++) {
        const h = (c.leader + n) % 4;
        if (c.suit[h] === c.suit[best] ? c.rank[h] > c.rank[best] : this.strain < 4 && c.suit[h] === this.strain) best = h;
      }
      c.winner = best;
      if (best % 2 === 0) this.ns++; else this.ew++;
      c.nsTotal = this.ns; c.ewTotal = this.ew;
      this.tricks.push(c);
      this.current = newTrick(best);
    }
  }

  /* ------------------------------------------------ RealAdvisor: many random deals that fit what is known */
  const MAX_TRIES = 20000, MIN_DEALS = 10, UPDATE_MS = 400;

  class RealAdvisor {
    constructor(game, solver, random) { Object.assign(this, { game, solver, random: random || jRandom, hintFailures: 0 }); }

    /** Gives {options, deals, hintsIgnored, finished} from time to time, and null after every other deal. */
    *run(maxDeals, maxMillis) {
      const { game } = this, declarerSide = game.toPlay() % 2 === game.declarer % 2;
      const won = declarerSide ? game.declarerTricks() : game.defenceTricks();
      const target = declarerSide ? game.need() : 14 - game.need();
      const options = [], index = {}, playable = game.playable();
      for (let s = 0; s < 4; s++)
        for (let r = 14; r >= 2; r--)
          if (playable[s] & (1 << r)) options.push(index[s * 16 + r] = { suit: s, rank: r, success: 0, tricks: 0 });
      if (options.length === 1) { yield { options, deals: 0, hintsIgnored: false, finished: true }; return; }

      const t = game.current, trick = [];
      for (let i = 0; i < t.count; i++) { const h = (t.leader + i) % 4; trick.push(t.suit[h], t.rank[h]); }
      const start = performance.now();
      let lastUpdate = 0, deals = 0;
      while (deals < maxDeals) {
        const ms = performance.now() - start;
        if (deals >= MIN_DEALS && ms > maxMillis) break;
        const res = this.solver.solvePosition(this.deal(), game.strain, t.leader, trick);
        for (let i = 0; i + 2 < res.length; i += 3) {
          const o = index[res[i] * 16 + res[i + 1]], total = won + res[i + 2];
          o.tricks += total;
          if (total >= target) o.success++;
        }
        deals++;
        if (ms - lastUpdate > UPDATE_MS) {
          lastUpdate = ms;
          yield { options: this.sorted(options), deals, hintsIgnored: this.hintFailures > 0, finished: false };
        } else yield null;
      }
      yield { options: this.sorted(options), deals, hintsIgnored: this.hintFailures > 0, finished: true };
    }
    sorted(options) {
      const trump = this.game.strain;
      return options.map(o => ({ ...o })).sort((a, b) =>
        // equally good: keep trumps, then play the lowest card
        b.success - a.success || b.tricks - a.tricks || (a.suit === trump) - (b.suit === trump) || a.rank - b.rank || a.suit - b.suit);
    }
    /** One possible layout of the cards still held: 16 masks, hand * 4 + suit. */
    deal() {
      const { game, random } = this, base = Array(16).fill(0), hidden = [];
      for (let h = 0; h < 4; h++) {
        if (game.isKnown(h)) game.remaining(h).forEach((m, s) => { base[h * 4 + s] = m; });
        else hidden.push(h);
      }
      // cards that can only be in one hand go there first
      const unseen = game.unseen(), room = [0, 0, 0, 0], deck = [];
      for (const h of hidden) room[h] = game.cardsLeft(h);
      for (let s = 0; s < 4; s++) {
        const owners = hidden.filter(h => !game.isVoid[h][s]);
        for (let r = 2; r <= 14; r++) {
          if (!(unseen[s] & (1 << r))) continue;
          if (owners.length === 1) { base[owners[0] * 4 + s] |= 1 << r; room[owners[0]]--; } else deck.push(s * 16 + r);
        }
      }
      const anyHint = hidden.some(h => !game.hints[h].isEmpty());
      // when the hints cannot be met, don't waste time on them again and again
      const tries = !anyHint ? 1 : this.hintFailures >= 3 ? MAX_TRIES / 20 : MAX_TRIES;
      let best = null, bestDistance = Infinity;
      const whole = [0, 0, 0, 0];
      for (let k = 0; k < tries && bestDistance > 0; k++) {
        shuffle(deck, deck.length, random);
        const cards = base.slice();
        let next = 0, distance = 0;
        for (const h of hidden) for (let n = 0; n < room[h]; n++, next++) cards[h * 4 + (deck[next] >> 4)] |= 1 << (deck[next] & 15);
        if (anyHint) for (const h of hidden) {
          for (let s = 0; s < 4; s++) whole[s] = cards[h * 4 + s] | game.played[h][s];
          distance += game.hints[h].distance(whole);
        }
        if (distance < bestDistance) { bestDistance = distance; best = cards; }
      }
      if (bestDistance > 0) this.hintFailures++;
      return best;
    }
  }
  // the same rounding as in the Android app
  const percent = (o, deals) => deals === 0 ? 0 : Math.floor(Math.fround(100 * o.success / deals) + 0.5);
  const average = (o, deals) => deals === 0 ? 0 : Math.fround(o.tricks / deals);

  /* ------------------------------------------------ Auction */
  const PASS = 0, DOUBLE = 1, REDOUBLE = 2, FIRST_BID = 3;
  const order = strain => strain === NT ? NT : 3 - strain;
  const bidOf = (level, strain) => FIRST_BID + (level - 1) * 5 + order(strain);
  const isBid = call => call >= FIRST_BID;
  const levelOf = bid => Math.floor((bid - FIRST_BID) / 5) + 1;
  const strainOf = bid => order((bid - FIRST_BID) % 5);

  class Auction {
    constructor(dealer) { this.dealer = dealer; this.calls = []; }
    hand(index) { return (this.dealer + index) % 4; }
    toCall() { return this.hand(this.calls.length); }
    lastBid() { for (let i = this.calls.length - 1; i >= 0; i--) if (isBid(this.calls[i])) return i; return -1; }
    doubled() { for (let i = this.calls.length - 1; i >= 0 && !isBid(this.calls[i]); i--) if (this.calls[i] !== PASS) return this.calls[i]; return 0; }
    isLegal(call) {
      if (this.isOver()) return false;
      if (call === PASS) return true;
      const last = this.lastBid();
      if (isBid(call)) return call <= bidOf(7, NT) && (last < 0 || call > this.calls[last]);
      if (last < 0) return false;
      const ours = (this.calls.length - last) % 2 === 0;       // the last bid is by my side
      return call === DOUBLE ? !ours && this.doubled() === 0 : ours && this.doubled() === 1;
    }
    /** Three passes after a bid, or four passes at the start. */
    isOver() { return this.calls.length >= 4 && this.calls.slice(-3).every(c => c === PASS); }
    contract() {
      const last = this.lastBid();
      if (!this.isOver() || last < 0) return null;
      const strain = strainOf(this.calls[last]);
      // declarer: the first of the winning side to bid this strain, not always the last bidder
      let i = last % 2;
      while (!(isBid(this.calls[i]) && strainOf(this.calls[i]) === strain)) i += 2;
      return { level: levelOf(this.calls[last]), strain, doubled: this.doubled(), declarer: this.hand(i) };
    }
    add(call) { if (!this.isLegal(call)) throw new Error('illegal call'); this.calls.push(call); }
    undo() { this.calls.pop(); }
    clear() { this.calls = []; }
    toState() { return [this.dealer, ...this.calls]; }
    static fromState(a) { const x = new Auction(a[0]); a.slice(1).forEach(c => x.add(c)); return x; }
  }

  /* ------------------------------------------------ AuctionHints: simple natural bidding, close to SAYC.
     A call that is often artificial says nothing: a wrong hint is worse than no hint. */
  const partner = h => (h + 2) % 4;

  class AuctionHints {
    constructor(auction) {
      const four = v => [v, v, v, v];
      Object.assign(this, { auction, hints: [0, 1, 2, 3].map(() => new Hints()), passed: four(false), actions: four(0), since: four(0),
        shown: [0, 1, 2, 3].map(() => four(false)), hasDoubled: four(false), agreed: [-1, -1], artificial: [false, false],
        opener: -1, openLevel: 0, openStrain: 0 });
    }
    static read(auction) { const x = new AuctionHints(auction); x.run(); return x.hints; }
    run() {
      let last = -1;
      this.auction.calls.forEach((call, i) => {
        const h = this.auction.hand(i);
        if (call === PASS) this.pass(h, i);
        else if (call === DOUBLE) this.takeDouble(h, last);
        else if (call === REDOUBLE) this.redouble(h);
        else {
          if (this.opener < 0) this.open(h, levelOf(call), strainOf(call));
          else this.bid(h, i, levelOf(call), strainOf(call), last);
          last = call;
        }
        if (call !== PASS) this.actions[h]++;
        if (this.opener >= 0) this.since[h]++;
      });
    }
    quiet(h) { return this.actions[(h + 1) % 4] === 0 && this.actions[(h + 3) % 4] === 0; }
    pass(h, index) {
      if (this.opener < 0) { this.passed[h] = true; this.points(h, 0, 11); }
      else if (this.opener === partner(h) && this.since[h] === 0 && this.auction.calls[index - 1] === PASS && this.openLevel === 1)
        this.points(h, 0, this.openStrain === NT ? 9 : 6);          // could not answer partner's opening
    }
    takeDouble(h, last) {
      const side = h % 2;
      this.hasDoubled[h] = true;
      if (this.opener % 2 === side || this.actions[h] > 0 || this.actions[partner(h)] > 0) return;
      const level = levelOf(last), strain = strainOf(last);
      if (strain === NT) { if (level === 1 && this.openStrain === NT) this.points(h, 14, 37); }
      else if (level <= 3 && this.suitsShownBy(1 - side) === 1) { this.points(h, 11, 37); this.length(h, strain, 0, 4); }
    }
    redouble(h) {
      if (this.opener === partner(h) && this.actions[h] === 0 && this.openLevel === 1 && this.openStrain !== NT) this.points(h, 9, 37);
    }
    open(h, level, strain) {
      this.opener = h; this.openLevel = level; this.openStrain = strain;
      if (strain === NT) {
        this.artificial[h % 2] = true;
        if (level === 1) this.points(h, 15, 17);
        if (level === 2) this.points(h, 20, 21);
        if (level <= 2) this.balanced(h);
        return;
      }
      if (level === 1) { this.points(h, 11, 21); this.show(h, strain, strain <= 1 ? 5 : 3); }
      else if (level === 2 && strain === 3) { this.artificial[h % 2] = true; this.points(h, 18, 37); }
      else if (level === 2) { this.points(h, 5, 11); this.show(h, strain, 6); }
      else if (level === 3) { this.points(h, 3, 11); this.show(h, strain, 6); }
      else { if (level === 4) this.points(h, 3, 14); this.show(h, strain, 7); }
    }
    bid(h, index, level, strain, last) {
      const side = h % 2, p = partner(h), { actions, artificial, agreed, opener } = this;
      const cheapest = order(strain) > order(strainOf(last)) ? levelOf(last) : levelOf(last) + 1, jump = level - cheapest;
      if (level >= 5 || (level === 4 && strain === NT)) {            // asking for aces, answers, cue bids
        if (agreed[side] !== strain) artificial[side] = true;
        return;
      }
      if (opener === p && this.openStrain === NT && actions[h] === 0) return this.answerNotrump(h, level, strain);
      if (artificial[side]) return;
      if (strain !== NT && this.shownBy(1 - side, strain)) {         // a bid in their suit
        if (actions[h] === 0 && opener === p) this.points(h, 9, 37);
        if (actions[h] === 0 && actions[p] === 0) artificial[side] = true;   // two-suited
        return;
      }
      if (actions[h] > 0) this.again(h, level, strain, jump);
      else if (opener === p) this.answer(h, level, strain, jump);
      else if (actions[p] === 0) this.overcall(h, index, level, strain, jump);
      else this.advance(h, level, strain, jump);
    }
    answerNotrump(h, level, strain) {
      if (this.openLevel !== 1 || !this.quiet(h)) return;
      if (level === 2 && strain === 2) this.length(h, 1, 5, 13);        // transfer to hearts
      else if (level === 2 && strain === 1) this.length(h, 0, 5, 13);   // transfer to spades
      else if (level === 3 && strain === NT) this.points(h, 8, 17);
    }
    answer(h, level, strain, jump) {
      const quiet = this.quiet(h);
      if (strain === this.openStrain) {
        const major = strain <= 1;
        if (this.openLevel === 1) {
          this.length(h, strain, 3, 13);
          if (major && jump === 0 && level === 2) this.points(h, quiet ? 5 : 3, 11);
          if (major && level === 3) this.points(h, 0, 12);
        }
        this.agreed[h % 2] = strain;
      } else if (this.openLevel > 1) {
        if (strain !== NT && jump === 0) this.show(h, strain, 5);
      } else if (strain === NT) {
        if (level === 1) this.points(h, 5, 12);
        if (level === 2) this.points(h, 9, 37);
        if (level === 3) this.points(h, 11, 17);
        if (level === 2 && jump > 0) this.artificial[h % 2] = true;     // often asks for shortness
      } else if (jump === 0) {
        this.points(h, level === 1 ? 5 : 9, 37);
        this.show(h, strain, 4);
      } else this.artificial[h % 2] = true;                             // a jump in a new suit has too many meanings
    }
    overcall(h, index, level, strain, jump) {
      if (this.openStrain === NT || this.artificial[1 - h % 2]) { this.artificial[h % 2] = true; return; }
      const calls = this.auction.calls, lastSeat = calls[index - 1] === PASS && calls[index - 2] === PASS;
      if (strain === NT) {
        if (level === 1) { this.points(h, lastSeat ? 10 : 14, 18); this.balanced(h); }
        else if (level === 2 && this.openLevel === 2) this.points(h, 14, 19);
        this.artificial[h % 2] = true;
      } else if (jump === 0) {
        this.points(h, level === 1 ? 7 : lastSeat ? 8 : 10, 18);
        this.show(h, strain, 5);
      } else {
        if (this.openLevel === 1) this.points(h, 3, 13);
        this.show(h, strain, 6);
      }
    }
    advance(h, level, strain, jump) {
      const p = partner(h);
      if (strain === NT) { if (level === 1) this.points(h, 5, 12); }
      else if (this.shown[p][strain]) { this.length(h, strain, 3, 13); this.agreed[h % 2] = strain; }
      else if (this.hasDoubled[p]) {
        if (jump > 0 && level <= 3) this.points(h, 7, 37);
        this.show(h, strain, jump > 0 ? 4 : 3);
      } else if (jump === 0) this.show(h, strain, 5);
    }
    again(h, level, strain, jump) {
      const side = h % 2, p = partner(h), { actions, agreed, shown, opener } = this;
      if (strain === NT) {
        if (h === opener && this.openLevel === 1 && actions[h] === 1 && this.quiet(h) && agreed[side] < 0) {
          if (level === 1) this.points(h, 11, 15);
          if (level === 2 && jump === 1) this.points(h, 17, 20);
        }
        if (level <= 2) this.artificial[side] = true;                   // after a notrump rebid, new suits are often questions
      } else if (shown[h][strain]) {
        if (agreed[side] !== strain && !shown[p][strain]) this.length(h, strain, Math.min(7, this.hints[h].minLen[strain] + 1), 13);
      } else if (shown[p][strain]) {
        // opener raises with support; the other hand may only choose between two suits
        this.length(h, strain, h === opener && actions[h] === 1 ? 3 : 2, 13);
        agreed[side] = strain;
      } else if (level <= 3 && agreed[side] < 0 && this.suitsShownBy(side) < 3) this.show(h, strain, h === opener && strain >= 2 ? 3 : 4);
    }
    shownBy(side, suit) { return this.shown[side][suit] || this.shown[side + 2][suit]; }
    suitsShownBy(side) { return [0, 1, 2, 3].filter(s => this.shownBy(side, s)).length; }
    show(h, suit, min) { this.length(h, suit, min, 13); this.shown[h][suit] = true; }
    balanced(h) { for (let s = 0; s < 4; s++) this.length(h, s, 2, 5); }
    /** Narrows the points. Information that contradicts earlier calls is dropped. */
    points(h, min, max) {
      if (this.passed[h]) min = Math.min(min, 8);                       // a passed hand bids the same with less
      const x = this.hints[h], low = Math.max(x.minHcp, min), high = Math.min(x.maxHcp, max);
      if (low > high) return;
      x.minHcp = low; x.maxHcp = high;
    }
    length(h, suit, min, max) {
      const x = this.hints[h], low = Math.max(x.minLen[suit], min), high = Math.min(x.maxLen[suit], max);
      const total = low - x.minLen[suit] + x.minLen.reduce((a, b) => a + b, 0);
      if (low > high || total > 13) return;
      x.minLen[suit] = low; x.maxLen[suit] = high;
    }
  }

  self.Bridge = { RANKS, Deal, PlayEngine, Hints, RealGame, RealAdvisor, Auction, AuctionHints, percent, average, hcp, count,
    PASS, DOUBLE, REDOUBLE, bidOf, isBid, levelOf, strainOf };
})();
