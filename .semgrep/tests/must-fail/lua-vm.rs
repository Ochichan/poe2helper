use mlua::{Lua, LuaOptions, StdLib};

fn unrestricted_vm() {
    let _ = unsafe { Lua::unsafe_new() };
    let _ = Lua::new();
    let _ = Lua::new_with(StdLib::IO | StdLib::DEBUG, LuaOptions::default());
    let _ = StdLib::FFI;
    let _ = StdLib::ALL;
    let _ = mlua::prelude::Lua::new();
    let _ = StdLib::from_bits_retain(0);
}
