//ported from python using chatgpt lol
const DEBUG_INTERP = false;
const DEBUG_PARSER = false;
const DEBUG_STACK  = false;
const DEBUG_INGEST = false;
const fs = require("fs");
const util = require("util");
class TerminationFound extends Error {
    constructor(...args) {
        super(...args);
        this.name = 'TerminationFound';
    }
}
class WitherParser {
    constructor(src) {
        this.states = {};
        this.ingest(src);
    }
    ingest(source) {
        let lines = source.split('\n').filter(Boolean);
        let hdr = lines.slice(0, 2);
        let remainder = lines.slice(2);
        this.hdr = hdr;
        console.log(`Processing ${remainder.length} lines of wither`);
        for (let line of remainder) {
            this.ingestLine(line);
        }
    }
    ingestLine(line) {
        let words = line.split(' ').filter(Boolean);
        if (DEBUG_INGEST) {
            console.log(`Processing ${words.length} words of wither`, words);
        }
        let s = words[0];
        if (this.states[s]) {
            throw new Error(`Redeclaration of state ${s}!`);
        }
        if (words[1] !== ":=") {
            throw new Error("Syntax error (expected := after state name)");
        }
        let stateSeries = { 0: [], id: "Any" };
        this.recurse(words.slice(2), stateSeries);
        if (!(1 in stateSeries)) {
            stateSeries = stateSeries[0];
        } else {
            stateSeries = [stateSeries];
        }
        this.states[s] = stateSeries;
    }
    recurse(tape, series, terminate = "", idx = 0) {
        if (DEBUG_PARSER) {
            console.log(`${'\t'.repeat(idx)}Recurse (${terminate}):`, series, tape);
        }
        if (tape.length === 0) {
            if (terminate !== "") {
                throw new Error(`Expected to reach ${terminate} before EOL`);
            }
            return;
        }
        let word = tape.shift();
        if (word === terminate) {
            throw new TerminationFound();
        }
        if (word.startsWith('"')) {
            series[idx].push({ id: "Match", 0: word.replace(/^"|"$/g, "") });
        } else if (word === "?(") {
            let subseries = { 0: [], id: "Any" };
            try {
                this.recurse(tape, subseries, ")", 0);
            } catch (e) {
                if (e instanceof TerminationFound) {
                    if (!(1 in subseries)) {
                        subseries = subseries[0];
                    } else {
                        subseries = [subseries];
                    }
                    series[idx].push({ id: "Optional", 0: subseries });
                } else {
                    throw e;
                }
            }
        } else if (word === "*{") {
            let subseries = { 0: [], id: "Any" };
            try {
                this.recurse(tape, subseries, "}", 0);
            } catch (e) {
                if (e instanceof TerminationFound) {
                    if (!(1 in subseries)) {
                        subseries = subseries[0];
                    } else {
                        subseries = [subseries];
                    }
                    series[idx].push({ id: "Repeat", 0: subseries });
                } else {
                    throw e;
                }
            }
        } else if (/^[A-Za-z0-9]+$/.test(word)) {
            series[idx].push({ id: "Goto", 0: word });
        } else if (word === "|") {
            idx += 1;
            series[idx] = [];
        } else {
            throw new Error(`Unimplemented word ${word}`);
        }
        this.recurse(tape, series, terminate, idx);
    }
}
class WitherStack {
    constructor() {
        this.s = [];
        this.b = [];
    }
    newFrame() {
        this.s.unshift(this.b);
        this.b = [];
        if (DEBUG_STACK) {
            console.log(`@@@@ -> @@@ ${JSON.stringify(this.s)}`);
        }
    }
    endFrame() {
        if (DEBUG_STACK) {
            console.log(`@@@@ <- @@@ ${JSON.stringify(this.s)}`);
            console.log(`            ${JSON.stringify(this.b)}`);
        }
        let out = this.b;
        this.b = this.s.shift(); 
        return out;
    }
    buffer(v) {
        this.b.push(v);
        if (DEBUG_STACK) {
            console.log(`@@@@    @@@ ${JSON.stringify(this.b)}`);
        }
    }
    extend(v) {
        this.b.push(...v);
        if (DEBUG_STACK) {
            console.log(`@@@@ ## @@@ ${JSON.stringify(this.b)}`);
        }
    }
}
class WitherInterpreter {
    constructor(machine, hdr) {
        this.machine = machine;
        this.stack = new WitherStack();
        this.tags = JSON.parse(hdr[0]);
        this.drop = JSON.parse(hdr[1]);
    }
    run(source) {
        this.tape = source.replace(/\s+/g, "");
        this.stack.newFrame();
        let [success, remainder] = this.recurse("file", this.machine["file"], this.tape);
        if (!success) {
            console.error(`Error while processing at "${remainder}"`);
        }
        let topLevel = this.stack.endFrame();
        let out = {
            id: "file",
            children: topLevel
        };
        return out;
    }
    /**
     * Recursively interpret the machine definition on the given tape
     * @param {string} stateName  - Name of the current state/rule
     * @param {Array} stateRules  - Array of parse rules for that state
     * @param {string} tape       - Remaining input
     * @returns {[boolean, string]} - [success, remainderOfTape]
     */
    recurse(stateName, stateRules, tape) {
        for (let rule of stateRules) {
            switch (rule.id) {
                case "Match": {
                    if (tape.startsWith(rule[0])) {
                        if (DEBUG_INTERP) {
                            console.log(`____ Matched ${rule[0]} ${stateName} ${tape}`);
                        }
                        tape = tape.slice(rule[0].length);
                        if (!this.drop.includes(rule[0])) {
                            this.stack.buffer({
                                id: stateName,
                                children: [],
                                text: rule[0]
                            });
                        }
                    } else {
                        return [false, tape];
                    }
                    break;
                }
                case "Optional": {
                    let subrules = rule[0];
                    let [v, newTape] = this.recurse(stateName, subrules, tape);
                    if (v) {
                        tape = newTape; 
                    }
                    break;
                }
                case "Repeat": {
                    this.stack.newFrame();
                    let subrules = rule[0];
                    let success = true;
                    let localTape = tape;
                    while (success) {
                        let [v, newTape] = this.recurse(stateName, subrules, localTape);
                        if (v) {
                            localTape = newTape;
                        } else {
                            tape = newTape;
                            let repeatedNodes = this.stack.endFrame();
                            this.stack.extend(repeatedNodes);
                            success = false;
                        }
                    }
                    break;
                }
                case "Goto": {
                    if (DEBUG_INTERP) {
                        console.log(`)(}{)( call ${stateName} -> ${rule[0]} ${tape}`);
                    }
                    this.stack.newFrame();
                    let [v, newTape] = this.recurse(rule[0], this.machine[rule[0]], tape);
                    if (!v) {
                        this.stack.endFrame();
                        if (DEBUG_INTERP) {
                            console.log(`)(}{)( retn ${rule[0]} -> ${stateName} <failed>`);
                        }
                        return [false, tape];
                    } else {
                        let subNodes = this.stack.endFrame();
                        if (DEBUG_INTERP) {
                            console.log(`)(}{)( retn ${rule[0]} -> ${stateName}`, subNodes);
                        }
                        if (this.tags.includes(rule[0]) && tape !== newTape) {
                            this.stack.buffer({
                                id: rule[0],
                                children: subNodes
                            });
                        } else {
                            this.stack.extend(subNodes);
                        }
                        tape = newTape;
                    }
                    break;
                }
                case "Any": { 
                    let branches = Object.keys(rule)
                        .filter(k => /^\d+$/.test(k))   
                        .map(k => rule[k]);
                    let found = false;
                    for (let sequence of branches) {
                        let [v, newTape] = this.recurse(stateName, sequence, tape);
                        if (v) {
                            tape = newTape;
                            found = true;
                            break;
                        }
                    }
                    if (!found) {
                        return [false, tape];
                    }
                    break;
                }
                default:
                    throw new Error(`Unknown rule id: ${rule.id}`);
            }
        }
        return [true, tape];
    }
}
module.exports = {
WitherParser,
WitherStack,
WitherInterpreter,
TerminationFound,
DEBUG_INTERP,
DEBUG_PARSER,
DEBUG_STACK,
DEBUG_INGEST,
};