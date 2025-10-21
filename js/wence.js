
const util = require('util');
const { EventEmitter, on } = require('events');
let gid = 0;
let lid = 0;
let log = (node, string) => console.log(`${node.gid}: ${string}`)
//let log = (x) => (x)

const DEBUG_WENCE_BUILD = true;
class CustomError extends Error {
  constructor(message) {
    super(message);
    this.name = "CustomError"; // Optional: set a specific error name
  }
}

const show = (x) => util.inspect(x, {showHidden: false, depth: null, colors: true})

const global_hook_step = (x) => {
    return false;
}





const WenceCompiler = function (ast) {
    const self = this;


    self.blockTable = {};
    self.point_flows = new EventEmitter();
    let blockCounter = 0;
   
    const node_has_children = (node) => {
        return node.children && node.children.length > 0
    }
    
    self.passes = [
        [ [(node)=>!node.gid,(node)=>{node.gid = gid++; return true; }], [()=>true,()=>true]], /* assign gids */
        [   // Pass 0   
            [
                (node) => node && node.id === "block" && node.children && node.children.length > 0,
                (node) => {
                    if(!node.children.every(child => child.id === "statement")) throw new Error(`Only statements expected underneath blocks (sorry, bad message. no introspection for you. it's literally the first pass wcgw)`)


                    const newId = "block_" + (blockCounter++);
                    node.id = newId;
                    self.blockTable[newId] = {...node}

                    node.id = "blockRef";
                    node.blockId = newId;

                    node.build_flow_raw = (upstreamWire) => { 
                        /* just a transparent connector to the target block */
                        let this_block = self.blockTable[newId].build_flow(upstreamWire);
                        return async function* flow_blockref(params) { 
                            
                            for await(const v of this_block(params)) {
                                log(node, `stepped blockref ${show(v)}`)
                                yield v;
                            }
                        }
                    }
                    delete node.children
                    return true;


            }],[()=>true,()=>true]
        ],[
          /* assign memoizing proxy */
          [(node)=>!node.build_flow, (node) => { 
            node.build_flow = (upstreamWire) => {
                if (!node._flowcache) {
                    node._flowcache = new WeakMap(); // or Map, depending on how you identify “same wire”
                }

                if (node._flowcache.has(upstreamWire)) {
                    return node._flowcache.get(upstreamWire);
                }
                const downstream = node.build_flow_raw(upstreamWire);
                node._flowcache.set(upstreamWire, downstream);
                return downstream
            }
                        
          }], [()=>true,()=>true]
        ],[ // Pass 1
            [
                (node) => node && node.id === "name" && node.children && node.children.length > 0,
                (node) => {
                    // fold name into node.value
                    let collected = "";
                    node.children.forEach((ch) => {
                        if (ch.id === "letter" || ch.id === "digit") {
                            collected += (ch.text || "");
                        }
                    });
                    node.value = collected;
                    
                    node.build_flow_raw = (upstreamWire) => { 
                        /* Expectation: Receive scope - Return Value */
                        /* network optimization wise, the upstreamWire has often been passed down by parents */
                        return async function* flow_name(params) { 
                            for await (const v of upstreamWire(params)) {
                                const r = {values: [v.scope[node.value]], scope: v.scope}
                                log(node, `stepped name ${show(node)} ${show(r)}`)
                                yield r
                            }
                        }
                    }

                    delete node.children
                    return false;
            }],[ // Pass 1
                (node) => node && node.id === "string" && node.children && node.children.length > 0,
                (node) => {
                    // fold name into node.value
                    let collected = "";
                    node.children.forEach((ch) => {
                        if (ch.id === "printable") { collected += (ch.text || ""); }
                    });
                    node.value = collected;
                    throw new error(`UIMPLEMENTED: string`)
                    delete node.children
                    return false;
            }],[
                (node) => node && node.id === "integer" && node.children && node.children.length > 0,
                (node) => {
                    let collected = "";
                    node.children.forEach((ch) => {
                        if (ch.id === "base10" || ch.id === "base16") {
                            ch.children.forEach((c2) => {
                                if (c2.id === "digit" || c2.id === "hex") {
                                    collected += (c2.text || "");
                                } else if (c2.text) {
                                    collected += c2.text;
                                }
                            });
                        } else if (ch.text) {
                            collected += ch.text;
                        }
                    });
                    node.value = Number(collected);
                    
                    node.build_flow_raw = (upstreamWire) => { 
                        
                        return async function*flow_number(params) { 
                            
                            while(!global_hook_step(node)) {
                                log(node, `stepped number ${node.value}`)
                                yield {values: [node.value], scope: {}}
                            }
                        }
                    }

                    delete node.children
                    return true;
            }],[()=>true,()=>true]
        ],[// Pass 2
            [
                (node) => node && node.id === "filter" && node.children && node.children.length > 0,
                (node) => {  
                    if(!node.children.every(child => child.id === "twople" && child.children && child.children.length === 2)) {
                        log(node);   
                        throw new Error(`Invalid filter child ${child.id}:${child.children} expected twople:[equation,block] (pass 2)`)
                    }
                    if(!node.children.every(child => child.children.every(grandchild => !node_has_children(grandchild)))) return false

                    node.children.forEach((child => {
                        child.condition = child.children[0];
                        child.target    = child.children[1];
                        delete child.id;
                        delete child.children;
                    }));
                    node.slots = node.children;

                    node.build_flow_raw = (upstreamWire) => { 

                        const slot_flow_factories = node.slots.map(s => {
                            const this_condition_factory = s.condition.build_flow(upstreamWire)
                            const inline_filter = async function*flow_filter_conditions(params) {
                                for await(const v of this_condition_factory(params)) {
                                    log(node, `stepped inline filter condition ${show(v)}`)
                                     if(!!v.values[0]) yield v; 
                                }
                            }
                            const this_target_factory = s.target.build_flow(inline_filter);
                            return async function* flow_filter_target(params) {
                                for await(const v of this_target_factory(params)) {
                                    log(node, `stepped filter block results ${show(v)}`)
                                    yield v; /* each flow generator yields each block result */
                                }
                            }
                        })
                        return async function* flow_filter(params) { 
                            /* expectation: receive scope, identify hot blocks, outflow result of hot blocks 1 by 1 */
                            let slot_flows = slot_flow_factories.map(f => f(params)).map(s => ({s, p: s.next()})) 
                            /* after: array of [generator, next_promise] */ 
                            while(!global_hook_step(node)) {
                                /* step result: yield results of any blocks which fire. */
                                const {i, r} =  await Promise.race(slot_flows.map((s,i) => s.p.then(r => ({i: i, r: r}))));
                                log(node, `stepped block result out of filter ${show(r.value)}`)
                                slot_flows[i].p = slot_flows[i].s.next();
                                yield r.value;  /*ugly but required by js*/
                            }   
                        }
                    }

                    delete node.children;
                    return true;
            }],[
                (node) => node && node.id === "equation" && node.children && node.children.length > 0,
                (node) => {
                    if(node.children && !node.children.every(child => (!child.children || child.children.length == 0))) return false;
                    if(node.children[1].id != "operator") throw new Error(`Invalid equation child ${node.children[1].id}, expected operator (pass 2)`);
                    let lhs = node.children[0];
                    let rhs = node.children[2];
                    let op  = Object.fromEntries([
                        ["==", (lv,rv) => (lv) == (rv)],
                        ["!=", (lv,rv) => (lv) != (rv)],
                        [">",  (lv,rv) => (lv) >  (rv)],
                        ["<",  (lv,rv) => (lv) <  (rv)],
                        [">=", (lv,rv) => (lv) >= (rv)],
                        ["<=", (lv,rv) => (lv) <= (rv)],
                        ["&&", (lv,rv) => (lv) && (rv)],
                        ["||", (lv,rv) => (lv) || (rv)],
                        ["+",  (lv,rv) => (lv) +  (rv)],
                        ["-",  (lv,rv) => (lv) -  (rv)],
                        ["*",  (lv,rv) => (lv) *  (rv)],
                        ["/",  (lv,rv) => (lv) !== 0 ? Math.floor(lv / rv) : NaN],
                        ["%",  (lv,rv) => (lv) !== 0 ? (lv % rv) : NaN]
                    ])[node.children[1].text];
                    node.value = node.children[1].text;
                    node.build_flow_raw = (upstreamWire) => { 
                        /* Expectation: Receive scope - compute result - outflow value */
                        const child_iters_factories = [lhs.build_flow(upstreamWire),rhs.build_flow(upstreamWire)]

                        return async function* flow_equation(params) { 
                            const child_iters = child_iters_factories.map(f => f(params))
                            
                            while(!global_hook_step(node)) {
                                let step = await Promise.all(child_iters.map(iter => iter.next()))
                                if(step.some(r => r.done)) { /* ??? */ log(node, `Didn't ever expect done in equation???`)}
                                
                                let v = step.map(r => r.value)
                                let lv = v[0]
                                let rv = v[1]
                                let res = {values: [op(lv.values[0], rv.values[0])], scope: {...lv.scope, ...rv.scope}}
                                let sanity = Object.keys(lv.scope).every(key => !(key in rv.scope) || lv.scope[key] === rv.scope[key])
                                log(node, `Stepped equation node (${sanity}) ${show(node)}\n\tlhs: ${show(lv)}\n\trhs: ${show(rv)}\n\tres: ${show(res)}}`)
                                yield res
                            }
                       }
                    }
                    delete node.children;
                    return true;
            }],[
                (node) => node && node.id === "glom" && node.children && node.children.length > 0,
                (node) => {
                    if(node.children && !node.children.every(child => (!child.children || child.children.length == 0))) return false;
                    node.values = node.children;
                    node.build_flow_raw = (upstreamWire) => { 
                        /* Expectation: Receive scope, compute array of children values, emit array of results */
                        const child_iters_factory = node.values.map((v) => v.build_flow(upstreamWire))

                        return async function* flow_glom(params) { 
                            
                            /* pass incoming wire to children, get yielders as array */
                            const child_iters = child_iters_factory.map((f) => f(params))
                            while(!global_hook_step(node)) {
                                /* awaiting child_yielders[N].next() gets a values[],scope pair */
                                let step = await Promise.all(child_iters.map(w => w.next())).then((these) => these.map(v => v.value))
                                let values = step.map(v => v.values[0])
                                let scopes = step.map(v => v.scope)
                                let new_scope = Object.assign({}, ...scopes)
                                let sanity = scopes.every(scope => Object.keys(scopes[0]).every(key => !(key in scope) || scope[key] === scopes[0][key]))
                                log(node, `stepped glom: ${sanity}\n\t${show(values)}\n\t${(show(scopes))}\n\t${(show(new_scope))}`)
                                yield {values: values, scope: new_scope} /* todo think better about how scope gets passed around, when drop, etc */
                            }       
                        }
                    }
                    delete node.children;
                    return true;
            }],[
                (node) => node && node.id === "flowpoint" && node.children && node.children.length > 0,
                (node) => {
                    if(node.children && !node.children.every(child => (!child.children || child.children.length == 0))) return false;
                    node.labels = []
                    node.children.forEach((child) => {
                        if(child.id != "name") throw new Error(`Invalid flowpoint child ${child.id}, expected name (pass 2)`)
                        node.labels.push(child.value)
                        delete child;
                    });

                    node.build_flow_raw = (upstreamWire) => { 

                        const label_indexer = (upstreamWire, label, index) => {
                            return async function* flow_indexer(params){
                                this.label = label;
                                for await(const v of upstreamWire(params)) {
                                    if(v.values.length > index) {
                                        v.scope[label] = v.values[index];
                                        v.nid = node.gid
                                        log(node, `emit ${show(v)}`, )
                                        self.point_flows.emit(label, v)
                                        yield v
                                    }
                                }
                            }
                        }
                        const global_multiplexer = (label, label_indexer) => {
                           const receiver = on(self.point_flows, label)[Symbol.asyncIterator]();
                           let global = receiver.next()
                            return async function* flow_multiplexer(params) {
                                const this_indexer = label_indexer(params)
                                
                                
                                let local = this_indexer.next()
                                while(!global_hook_step(node)){
                                    let {r,p} = await Promise.race([global,local].map(p=>p.then(r => ({r: r, p: p}))))
                                    log(node, `rec ${node.gid} ${show(r)}`)
                                    if(p===global) {
                                        global = receiver.next()
                                        if(r.value[0].nid > node.gid)
                                            yield r.value[0]
                                    } else if(p === local) {
                                        local = this_indexer.next()
                                        yield r.value
                                    }
                                    
                                }
                                
         
                            }
                        }   
                        const satisfier = (upstreamWire, labels) => {
                            const this_set = labels.map((label, index) => global_multiplexer(label, label_indexer(upstreamWire, label, index)))
                            return async function* flow_satisfier(params) {
                                const child_yielders = this_set.map(p => p(params))
                                while(!global_hook_step(node)) {
                                    let step = await Promise.all(child_yielders.map(w => w.next()))
                                    let results = step.map((pr) => pr.value)
                                    let scopes = results.map(v => v.scope)
                                    log(node, `satisfier got step ${show(step)}`)
                                    yield {values: [], scope: Object.assign({}, ...scopes)}
                                }    
                            }
                        }
                        const this_satisfier = satisfier(upstreamWire, node.labels)
                        return async function* flow_flowpoint(params) {
                            for await(const v of this_satisfier(params)) {
                                log(node, `stepped flowpoint ${show(v)}`)
                                yield v;
                            }
                        }
                    }
                    delete node.children;
                    return true;
            }], 
            [()=>true,()=>true]
        ],
        // Pass 3
        [
            [
                (node) => node && node.id === "statement" && node.children && node.children.length > 0,
                (node) => {  
                    node.sequence    = node.children;

                    node.build_flow_raw = (upstreamWire) => { 
                        const this_sequence = node.sequence.reduce((i,n) => n.build_flow(i), upstreamWire)
                        return async function*(params) {  
                                    let this_flow = this_sequence(params)
                                    for await(const v of this_flow) {
                                        log(node, `step statement ${show(v)}`)
                                        yield {...v}
                                        /* todo statements should really be connecting an upstream for `_` */
                                        /* statement/block flow is "leaky" - output is always yielded for every flow */
                                    }   
                                }
                    }
                    
                    delete node.children;
                    return true;
            }],[()=>true,()=>true]
        ],[ //pass 4
            [
                
                (node) => node.id.startsWith("block_") && node.children && node.children.length > 0,
                (node) => {
                    if(!node.children.every((child) => child.id == "statement")) throw new Error(`Error! expected only statements on block! who knows...`)
                    node.statements = node.children;
                    
                    node.build_flow_raw = (upstreamWire) => { 
                        const these_flows = node.statements.map((v) => v.build_flow(upstreamWire))
                        return async function*(params) { 
                            
                            let statement_flows = these_flows.map(f => f(params)).map(s => ({s, p: s.next()})) 
                            while(!global_hook_step()) {
                                const {i, r} =  await Promise.race(statement_flows.map((s,i) => s.p.then(r => ({i: i, r: r}))));
                                log(node, `yield from block: ${show(r)}`);
                                statement_flows[i].p = statement_flows[i].s.next();
                                //yield r.value;
                            }
                        }
                    }

                    delete node.children;
                }
            ],[()=>true,()=>true]    
        
        ],
        [ //sanity
            [(node)=>node.children && node.id != 'file',(node) => { throw new Error(`Children detected on node at end of compilation: ${show(node)}`)}]
        ]
    ];




    /**
     * TODO: Rewrite walker. made by chatGPT lmao. This should be just a couple of simple `map`/`while(!every())` calls I think. 
     */
    const applySinglePassToNode = (rootNode, pass) => {
        let allReturnedTrue = true;

        const applyPass = (node) => {
            if (!node || typeof node !== "object") {
                return;
            }
            // For each [cond, act] in the pass, apply once if the condition matches
            for (let i = 0; i < pass.length; i++) {
                const [cond, act] = pass[i];
                if (cond(node)) {
                    const result = act(node);
                    if(node.children && node.children.length == 0) {
                        delete node.children
                    }
                    // If the result is false, it means we've transformed or we want another pass on this node
                    if (!result) {
                        allReturnedTrue = false;
                    }
                    break;
                }
            }
            // Continue traversing children
            if (node.children) {
                node.children.forEach((ch) => applyPass(ch));
            }
        };

        applyPass(rootNode);
        return allReturnedTrue;
    };

    /**
     * Apply an entire pass globally to the AST + each block,
     * repeating until it returns true for every node in a single iteration.
     */
    const applyPassUntilStable = (pass) => {
        let stabilized = false;
        let anyChanges = false;

        while (!stabilized) {
            stabilized = true;

            // 1) Apply pass to the main ast
            const mainResult = applySinglePassToNode(ast, pass);
            if (!mainResult) {
                stabilized = false;
                anyChanges = true;
            }

            // 2) Apply pass to each block's AST
            for (let blockId of Object.keys(self.blockTable)) {
                const blockRoot = self.blockTable[blockId];
                const blockResult = applySinglePassToNode(blockRoot, pass);
                if (!blockResult) {
                    stabilized = false;
                    anyChanges = true;
                }
            }
        }
        return anyChanges;
    };

    /**
     * The build process: for each pass in `self.passes`, keep applying it
     * until no changes are produced in the root AST or any block AST.
     */
    self.build = function () {
        for (let i = 0; i < self.passes.length; i++) {
            applyPassUntilStable(self.passes[i]);
        }
    };
};

module.exports = {
    WenceCompiler
};
