#!/usr/bin/env python3
"""Read-only, explicit-lock capability doctor. Trusted local artifacts only; no installer."""
import argparse, hashlib, json, os, pathlib, platform, re, shutil, signal, stat, subprocess, sys, tempfile
P=pathlib.Path
VERSION='2.0.0'
LOCK_SCHEMA=2
MAX_LOCK=1_000_000
MAX_ARTIFACT=1_000_000_000
class Fault(Exception):
    def __init__(self,status,code):self.status=status;self.code=code
def fail(code,status='mismatch'):raise Fault(status,code)
def reject_duplicates(items):
    result={}
    for k,v in items:
        if k in result:fail('duplicate-json-key')
        result[k]=v
    return result
def sha_file(path):
    st=path.stat()
    if not stat.S_ISREG(st.st_mode):fail('not-regular-file')
    if st.st_size>MAX_ARTIFACT:fail('artifact-too-large')
    h=hashlib.sha256();n=0
    with path.open('rb') as f:
        while data:=f.read(1024*1024):
            n+=len(data)
            if n>MAX_ARTIFACT:fail('artifact-too-large')
            h.update(data)
    if n!=st.st_size:fail('artifact-changed-during-read')
    return h.hexdigest(),n
def strict_keys(x,expected):
    if not isinstance(x,dict) or set(x)!=set(expected):fail('lock-schema')
def name(x):
    if not isinstance(x,str) or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}',x):fail('lock-schema')
def rel(x):
    if not isinstance(x,str) or len(x)>240 or '\\' in x or x.startswith('/') or any(a in ('','.','..') for a in x.split('/')):fail('unsafe-artifact-path')
def digest(x):
    if not isinstance(x,str) or not re.fullmatch(r'[a-f0-9]{64}',x):fail('lock-schema')
def load_lock(path,expected):
    digest(expected)
    with P(path).open('rb') as f:b=f.read(MAX_LOCK+1)
    if len(b)>MAX_LOCK or hashlib.sha256(b).hexdigest()!=expected:fail('lock-digest')
    try: lock=json.loads(b,object_pairs_hook=reject_duplicates)
    except (ValueError,UnicodeError):fail('lock-json')
    strict_keys(lock,['schema','profiles'])
    if lock['schema']!=LOCK_SCHEMA or not isinstance(lock['profiles'],dict) or not lock['profiles']:fail('lock-schema')
    for pid,profile in lock['profiles'].items():
        name(pid);strict_keys(profile,['host','target_host','provenance','groups','tools','capabilities','dynamic_llvm'])
        strict_keys(profile['host'],['os','arch']);name(profile['host']['os']);name(profile['host']['arch']);name(profile['target_host'])
        if not isinstance(profile['provenance'],dict):fail('lock-schema')
        if not all(isinstance(profile[k],dict) for k in ['groups','tools','capabilities']):fail('lock-schema')
        for gid,g in profile['groups'].items():
            name(gid);strict_keys(g,['root','artifacts']);name(g['root'])
            if not isinstance(g['artifacts'],list) or not (1<=len(g['artifacts'])<=512):fail('lock-schema')
            seen=set()
            for a in g['artifacts']:
                strict_keys(a,['file','bytes','sha256']);rel(a['file']);digest(a['sha256'])
                if type(a['bytes']) is not int or not 0<=a['bytes']<=MAX_ARTIFACT or a['file'] in seen:fail('lock-schema')
                seen.add(a['file'])
            if sum(a['bytes'] for a in g['artifacts'])>2_000_000_000:fail('group-byte-cap')
        for tid,t in profile['tools'].items():
            name(tid);strict_keys(t,['group','file','identity_kind','expected'])
            if t['group'] not in profile['groups']:fail('lock-schema')
            rel(t['file'])
            if t['file'] not in [a['file'] for a in profile['groups'][t['group']]['artifacts']]:fail('unlocked-executable')
            if {'rustc':'rust','clang':'clang','ld':'ld','node':'node','blood':'blood','rust-lld':'hash-only'}.get(tid)!=t['identity_kind']:fail('lock-schema')
            if not isinstance(t['expected'],dict):fail('lock-schema')
        for cid,c in profile['capabilities'].items():
            name(cid);strict_keys(c,['kind','target','groups','tools','blocked_reason']);name(c['target'])
            if c['kind'] not in ('rust-native','rust-wasm','rust-wasm-std','blood-vm','blocked'):fail('lock-schema')
            if not isinstance(c['groups'],list) or not isinstance(c['tools'],list) or any(x not in profile['groups'] for x in c['groups']) or any(x not in profile['tools'] for x in c['tools']):fail('lock-schema')
            if len(set(c['groups']))!=len(c['groups']) or len(set(c['tools']))!=len(c['tools']):fail('lock-schema')
            if any(profile['tools'][x]['group'] not in c['groups'] for x in c['tools']):fail('lock-schema')
            if c['kind']=='blocked':
                if not isinstance(c['blocked_reason'],str) or not c['blocked_reason'] or c['groups'] or c['tools']:fail('lock-schema')
            elif c['blocked_reason'] is not None:fail('lock-schema')
            # Purpose-built adapters; a manifest cannot supply executable commands.
            required={'rust-native':{'rustc','clang','ld'},'rust-wasm':{'rustc','rust-lld','node'},'rust-wasm-std':{'rustc','rust-lld','node'},'blood-vm':{'blood'},'blocked':set()}[c['kind']]
            if set(c['tools'])!=required:fail('lock-schema')
            if c['kind']=='rust-native' and c['target']!=profile['target_host']:fail('unsupported-target')
            if c['kind'] in ('rust-wasm','rust-wasm-std') and c['target']!='wasm32-unknown-unknown':fail('unsupported-target')
            if c['kind']=='blood-vm' and c['target']!='blood-vm':fail('unsupported-target')
            required_groups={'rust-native':{'rust-compiler','rust-host-std','native-linker'},'rust-wasm':{'rust-compiler','rust-wasm-std','wasm-linker','wasm-engine'},'rust-wasm-std':{'rust-compiler','rust-wasm-std','wasm-linker','wasm-engine'},'blood-vm':{'blood-bundle'},'blocked':set()}[c['kind']]
            if c['kind']=='rust-native' and profile['host']['os']=='Darwin':
                required_groups.add('mac-sdk')
                if profile['groups'].get('mac-sdk',{}).get('root')!='sdk':fail('lock-schema')
            if profile['dynamic_llvm'] is not None and 'rustc' in c['tools']:required_groups.add('homebrew-llvm')
            if not required_groups.issubset(c['groups']):fail('missing-required-locked-group')
        d=profile['dynamic_llvm']
        if d is not None:
            strict_keys(d,['group','file','driver'])
            if profile['host']['os']!='Darwin' or d['group']!='homebrew-llvm' or d['group'] not in profile['groups']:fail('lock-schema')
            rel(d['file']);rel(d['driver'])
            if d['file'] not in [a['file'] for a in profile['groups'][d['group']]['artifacts']]:fail('lock-schema')
            if d['driver'] not in [a['file'] for a in profile['groups']['rust-compiler']['artifacts']]:fail('lock-schema')
    return lock
def roots_arg(items):
    roots={}
    for item in items:
        if '=' not in item:fail('root-format')
        k,v=item.split('=',1);name(k)
        if not v or k in roots:fail('root-format')
        p=P(v)
        if not p.is_absolute():fail('root-must-be-absolute')
        roots[k]=p
    return roots
def path_at(root,file):
    # The explicit root may itself be a package-manager symlink; contained artifacts cannot escape it.
    try:
        r=root.resolve(strict=True);p=(r/file).resolve(strict=True)
    except (FileNotFoundError,NotADirectoryError):fail('artifact-missing','missing')
    except OSError:fail('artifact-inaccessible','blocked')
    if not p.is_relative_to(r):fail('artifact-escapes-root')
    if not p.is_file():fail('not-regular-file')
    return p
def check_group(profile,gid,roots):
    g=profile['groups'][gid];root=g['root']
    if root not in roots:fail('root-not-provided','missing')
    failures=[]
    for a in g['artifacts']:
        try:
            p=path_at(roots[root],a['file'])
            h,n=sha_file(p)
            if n!=a['bytes'] or h!=a['sha256']:fail('artifact-checksum:'+a['file'])
        except Fault as e:failures.append({'status':e.status,'reason':e.code,'file':a['file']})
        except OSError:failures.append({'status':'blocked','reason':'artifact-io','file':a['file']})
    if failures:
        top=next((f for f in failures if f['status']=='mismatch'),next((f for f in failures if f['status']=='blocked'),failures[0]))
        return {'status':top['status'],'reason':top['reason'],'failed_files':len(failures),'first_failure':top['file']}
    return {'status':'verified-artifacts','files':len(g['artifacts'])}
def run(args,cwd,env,timeout=60,output_limit=65536):
    # No inherited environment, no shell, no network commands. Local trusted binaries only.
    with tempfile.TemporaryFile() as stdout,tempfile.TemporaryFile() as stderr:
        try:
            proc=subprocess.Popen([str(x) for x in args],cwd=cwd,env=env,stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,start_new_session=True)
        except OSError:fail('execute-failed','blocked')
        try:code=proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            try:os.killpg(proc.pid,signal.SIGKILL)
            except ProcessLookupError:pass
            proc.wait();fail('timeout','blocked')
        stdout.seek(0);stderr.seek(0);out=stdout.read(output_limit+1);err=stderr.read(output_limit+1)
        if max(len(out),len(err))>output_limit:fail('tool-output-too-large','blocked')
        return code,out.decode('utf-8','replace'),err.decode('utf-8','replace')
def tool_identity(kind,exe,cwd,env):
    if kind=='hash-only':return {}
    args={'rust':['-vV'],'clang':['--version'],'ld':['-v'],'node':['--version'],'blood':['--version']}[kind]
    code,out,err=run([exe,*args],cwd,env,20)
    if code!=0:fail('version-command-failed','blocked')
    lines=(out+'\n'+err).strip().splitlines()
    if not lines:fail('version-output-empty','blocked')
    if kind=='rust':
        kv=dict(x.split(': ',1) for x in lines[1:] if ': ' in x)
        return {'banner':lines[0],**{k:kv.get(k) for k in ['release','commit-hash','commit-date','host','LLVM version']}}
    if kind=='clang':return {'banner':lines[0],'target':next((x for x in lines if x.startswith('Target: ')),None)}
    if kind=='ld':return {'banner':lines[0],'build':lines[1] if len(lines)>1 else None}
    return {'banner':lines[0]}
def verify_dynamic_llvm(profile,root_map,exe,tmp,env):
    d=profile['dynamic_llvm']
    locked=path_at(root_map[profile['groups'][d['group']]['root']],d['file'])
    driver=path_at(root_map[profile['groups']['rust-compiler']['root']],d['driver'])
    # Absolute install name is loader policy, not the supplied root. Resolve both
    # static dependency declarations to the same verified inode/path.
    for binary in (exe,driver):
        code,out,err=run(['/usr/bin/otool','-L',binary],tmp,env,15)
        if code:fail('otool-dependency-inspection-failed','blocked')
        matches=[line.strip().split(' (compatibility version',1)[0] for line in out.splitlines()[1:] if 'libLLVM.' in line]
        if len(matches)!=1 or not matches[0].startswith('/'):fail('llvm-install-name-unresolved')
        try: resolved=P(matches[0]).resolve(strict=True)
        except OSError:fail('llvm-install-name-missing','missing')
        if resolved!=locked:fail('llvm-loader-path-mismatch')
    # Observe actual dyld load on the verified compiler invocation. If tracing
    # unavailable, fail; static install names alone are not an execution receipt.
    code,out,err=run([exe,'-vV'],tmp,{**env,'DYLD_PRINT_LIBRARIES':'1'},20,1024*1024)
    if code:fail('llvm-loader-trace-failed','blocked')
    loaded=[line.split('> ',1)[1] for line in err.splitlines() if line.startswith('dyld[') and '> ' in line]
    llvm=[P(x).resolve() for x in loaded if 'libLLVM.' in P(x).name]
    drivers=[P(x).resolve() for x in loaded if P(x).name.startswith('librustc_driver-')]
    if llvm!=[locked] or drivers!=[driver]:fail('llvm-observed-load-mismatch')
    h,n=sha_file(locked);expected=next(a for a in profile['groups'][d['group']]['artifacts'] if a['file']==d['file'])
    if h!=expected['sha256'] or n!=expected['bytes']:fail('llvm-loaded-checksum')
    return {'status':'verified-observed-load','install_name_matches':True,'loaded_driver_matches':True,'resolved_llvm_matches_locked_root':True,'resolved_llvm_path':str(locked),'sha256':h,'bytes':n}

def make_env(tmp,profile,roots):
    # No arbitrary PATH/user env. Explicit checked tools invoked by full path; base OS paths only.
    return {'PATH':'/usr/bin:/bin','HOME':str(tmp),'TMPDIR':str(tmp),'XDG_CACHE_HOME':str(tmp/'cache'),'XDG_CONFIG_HOME':str(tmp/'config'),'LANG':'C','LC_ALL':'C',
            'BLOOD_OFFLINE':'1','BLOOD_NO_VERDICT_CACHE':'1'}
def smoke(kind,cap,profile,paths,roots,tmp,env):
    tmp.mkdir()
    target=cap['target'];host=profile['target_host']
    if kind.startswith('rust'):
        # Trusted explicit sysroot from compiler group, no rustup/cargo downloads.
        sysroot=roots[profile['groups'][profile['tools']['rustc']['group']]['root']].resolve()
        base=[paths['rustc'],'--sysroot',sysroot,'--target',target,'--edition=2024','--remap-path-prefix='+str(tmp)+'=/wl-doctor','--crate-name','wl_doctor_smoke','-C','metadata=wl-doctor-v1','-C','overflow-checks=on']
        code,out,err=run([paths['rustc'],'--print','target-list'],tmp,env,20)
        if code or target not in out.splitlines():fail('compiler-target-unsupported','unsupported')
        if kind=='rust-native':
            src=tmp/'native.rs';src.write_text('fn main(){println!("wl-doctor:{}",2+3)}\n');binary=tmp/'native'
            link=[paths['rustc'],'--sysroot',sysroot,'--target',host,'--edition=2024','-C','linker='+str(paths['clang']),'-C','link-arg=-fuse-ld='+str(paths['ld'])]
            if profile['host']['os']=='Darwin':
                if 'sdk' not in roots:fail('sdk-root-missing','missing')
                env={**env,'SDKROOT':str(roots['sdk'].resolve())}
            code,out,err=run([*link,src,'-o',binary],tmp,env)
            if code!=0 or not binary.is_file():fail('native-compile-link-failed','blocked')
            code,out,err=run([binary],tmp,env,15)
            if code or out.strip()!='wl-doctor:5':fail('native-execution-failed','blocked')
            return {'status':'verified','compile':'pass','link':'pass','execute':'wl-doctor:5'}
        src=tmp/'smoke.rs';src.write_text('#![no_std]\n#![no_main]\n#[panic_handler] fn panic(_: &core::panic::PanicInfo) -> ! { loop {} }\n#[unsafe(no_mangle)] pub extern "C" fn add(a:i32,b:i32)->i32 {a+b}\n')
        if kind=='rust-wasm-std':
            src.write_text('use std::{collections::BTreeMap, hint::black_box};\n#[unsafe(no_mangle)] pub extern "C" fn add(a:i32,b:i32)->i32 { let mut m=black_box(BTreeMap::new());m.insert("a",a);m.insert("b",b);let m=black_box(m);m["a"]+m["b"] }\n')
            # Ensure allocator and collection logic remain observable without host imports.
        output=tmp/'smoke.wasm'
        code,out,err=run([*base,'--crate-type=cdylib','-C','panic=abort','-C','opt-level=2','-C','strip=symbols','-C','linker='+str(paths['rust-lld']),src.name,'-o',output],tmp,env)
        if code or not output.is_file():fail('wasm-compile-link-failed','blocked')
        js=tmp/'smoke.cjs';js.write_text('const fs=require("node:fs");const b=fs.readFileSync(process.argv[2]);if(!WebAssembly.validate(b))process.exit(2);const m=new WebAssembly.Module(b);if(WebAssembly.Module.imports(m).length!==0)process.exit(3);const e=new WebAssembly.Instance(m).exports;if(e.add(2,3)!==5)process.exit(4);console.log("wl-doctor:wasm:0:5");\n')
        code,out,err=run([paths['node'],js,output],tmp,env,15)
        if code or out.strip()!='wl-doctor:wasm:0:5':fail('wasm-validation-execution-failed','blocked')
        h,n=sha_file(output)
        return {'status':'verified','mode':'std' if kind=='rust-wasm-std' else 'no_std','compile':'pass','link':'pass','imports':0,'execute':'2+3=5','bytes':n,'sha256':h}
    if kind=='blood-vm':
        (tmp/'package.blood').write_text('Package {\n name: "toolchainsmoke"\n version: "0.1.0"\n toolchain: "0.0.24"\n caps: []\n}\n')
        (tmp/'main.blood').write_text('namespace toolchainsmoke\npub fn add(a: u64,b: u64) -> u64 { a+b }\n')
        (tmp/'smoke_tests.blood').write_text('namespace toolchainsmoke\ntest "expected sum" { assert add(2,3) == 5 }\n')
        code,out,err=run([paths['blood'],'check'],tmp,env)
        if code:fail('blood-check-failed','blocked')
        code,out,err=run([paths['blood'],'test','--engine','vm'],tmp,env)
        if code or not re.search(r'executed=1 passed=1 failed=0 skipped=0 refused=0',out+'\n'+err):fail('blood-vm-execution-failed','blocked')
        return {'status':'verified','check':'pass','vm':'1/1'}
    fail('unsupported-adapter','unsupported')
def receipt_status(e):return {'status':e.status,'reason':e.code}
def doctor(lock,profile_id,root_map,requested,target):
    if profile_id not in lock['profiles']:fail('profile-unsupported','unsupported')
    profile=lock['profiles'][profile_id]
    caps=profile['capabilities']
    if target is not None:
        avail=[k for k,v in caps.items() if v['target']==target]
        if not avail:fail('target-unsupported','unsupported')
        if requested and any(x not in avail for x in requested):fail('target-capability-mismatch','unsupported')
        requested=requested or avail
    required=requested or list(caps)
    if any(x not in caps for x in required):fail('capability-unsupported','unsupported')
    actual={'os':platform.system(),'arch':platform.machine()}
    result={'discovery':{k:('present-unverified' if shutil.which(k) else 'absent-from-path') for k in ['rustc','blood','clang','wasm-ld','node']},'profile':profile_id,'host':actual,'expected_host':profile['host'],'target_host':profile['target_host'],'required':required,'groups':{},'tools':{},'capabilities':{}}
    if actual!=profile['host']:
        result['capabilities']={k:{'status':'blocked','reason':'host-mismatch'} for k in caps}
        return result,1
    used={g['root'] for g in profile['groups'].values()}
    if any(k not in used for k in root_map):fail('unexpected-root')
    with tempfile.TemporaryDirectory(prefix='wl-toolchain-doctor-') as scratch:
        tmp=P(scratch);env=make_env(tmp,profile,root_map);paths={}
        for gid in profile['groups']:
            try:result['groups'][gid]=check_group(profile,gid,root_map)
            except Fault as e:result['groups'][gid]=receipt_status(e)
            except OSError:result['groups'][gid]={'status':'blocked','reason':'artifact-io'}
        for tid,t in profile['tools'].items():
            group=result['groups'][t['group']]
            if group['status']!='verified-artifacts':
                result['tools'][tid]={'status':'blocked','reason':'group:'+t['group']};continue
            try:
                p=path_at(root_map[profile['groups'][t['group']]['root']],t['file'])
                if not os.access(p,os.X_OK):fail('not-executable','blocked')
                dynamic=None
                if tid=='rustc' and profile['dynamic_llvm'] is not None:
                    if result['groups'][profile['dynamic_llvm']['group']]['status']!='verified-artifacts':fail('llvm-group-unverified','blocked')
                    dynamic=verify_dynamic_llvm(profile,root_map,p,tmp,env)
                ident=tool_identity(t['identity_kind'],p,tmp,env)
                if ident!=t['expected']:
                    result['tools'][tid]={'status':'mismatch','reason':'compiler-build-identity','expected':t['expected'],'observed':ident};continue
                paths[tid]=p;result['tools'][tid]={'status':'verified-identity','identity':ident}
                if dynamic is not None:result['tools'][tid]['dynamic_llvm']=dynamic
            except Fault as e:result['tools'][tid]=receipt_status(e)
        for cid,c in caps.items():
            if c['kind']=='blocked':result['capabilities'][cid]={'status':'blocked','reason':c['blocked_reason']};continue
            bad=[g for g in c['groups'] if result['groups'][g]['status']!='verified-artifacts']
            badtools=[t for t in c['tools'] if result['tools'][t]['status']!='verified-identity']
            if bad or badtools:
                result['capabilities'][cid]={'status':'blocked','reason':'requirements-unverified','groups':bad,'tools':badtools};continue
            if cid not in required:
                result['capabilities'][cid]={'status':'available','reason':'smoke-not-requested'};continue
            try:result['capabilities'][cid]=smoke(c['kind'],c,profile,paths,root_map,tmp/cid,env)
            except Fault as e:result['capabilities'][cid]=receipt_status(e)
            except OSError:result['capabilities'][cid]={'status':'blocked','reason':'smoke-io'}
    if any(result['capabilities'][k]['status']!='verified' for k in required):
        result['next_step']='review explicit offline provision plan; no automatic action'
        return result,1
    return result,0
def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--lock',required=True);ap.add_argument('--digest',required=True);ap.add_argument('--profile',required=True)
    ap.add_argument('--root',action='append',default=[]);ap.add_argument('--require',action='append',default=[]);ap.add_argument('--target')
    args=ap.parse_args()
    binding={'schema':2,'doctor_version':VERSION,'doctor_sha256':sha_file(P(__file__).resolve())[0],'expected_lock_sha256':args.digest,'lock_verified':False}
    try:
        try:lock=load_lock(args.lock,args.digest)
        except (TypeError,KeyError,ValueError,AttributeError):fail('lock-schema')
        binding.update({'lock_schema':lock['schema'],'lock_sha256':args.digest,'lock_verified':True})
        result,code=doctor(lock,args.profile,roots_arg(args.root),args.require,args.target)
    except Fault as e:result=receipt_status(e);code=1
    except OSError:result={'status':'blocked','reason':'lock-io'};code=1
    result['receipt_binding']=binding
    print(json.dumps(result,sort_keys=True,indent=2));sys.exit(code)
if __name__=='__main__':main()
