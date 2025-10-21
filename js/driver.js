






const wence  = require("./wence.js");
const wither = require("./wither.js")
const fs = require("fs");
const util = require("util");
const show = (x) => util.inspect(x, {showHidden: false, depth: null, colors: true})

//let log = (x) => console.log(x)
let log = (x) => (x)
let build = (params) => {
    let prog = fs.readFileSync("./test.we").toString();
    let wi   = fs.readFileSync("./wence.wi").toString();
    

    let p = new wither.WitherParser(wi); 
    let i = new wither.WitherInterpreter(p.states,p.hdr);
    let c = new wence.WenceCompiler(i.run(prog));
    
    let t = c.build()
    console.log(show(c))
    console.log(prog);
    console.log("run:")
    let global_tt = 0;
    let external_flow = (params) => {
        let this_tt = 0;
        let this_gt = global_tt++;
        //console.log(`external flow instantiate ${this_gt}:\n\t${show(params)}`)//\n\t${new Error().stack}`)
        
        return async function*(params) {
            let r = {scope: {tt: this_tt++, gt: this_gt}, values: [69]}
            console.log(`external flow yields ${show(r)}`)
            yield (r)



            while(true) {
                /* this is OK because the external flow is only needed to prime the KPN.
                    The reader never stops pulling, so internal loops in the KPN provide a perminant stable tape 
                        (data "goes in circles" - no need for external flow)
                */
                log(`external flow yields nothing`)
                yield await new Promise(() => {});    
            }
            
        }([...params])
    }

    return async function*() {
        const r = c.blockTable['block_0'].build_flow(external_flow)(params)
        console.log('hi', show (r))
        
        for await(const v of r) {
            console.log(`main output: ${show(v)}`)
           

        }

        return undefined

        for await (const v of c.blockTable['block_0'].build_flow(external_flow)(params)) {
            console.log(`main output: ${show(v)}`)
            yield v;
        }
    }
}

async function main() {
    let out = []
    const r = build([0])()
    for await (const v of r) {
        out.push(v)
    }
    console.log(`Final Result: ${out}`)
    return out;
}

main().then((x) => {
    console.log("goodbye", show(x));
  })
  .catch(err => {
    // handle error
    console.error("Error in main:", err);
  });



