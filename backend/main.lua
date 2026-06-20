-- Backend (Lua) do plugin "Game Backlog".
-- Os status agora vivem nas proprias colecoes da Steam (lidas pelo frontend),
-- entao nao ha mais persistencia aqui. Este backend so existe para receber
-- linhas de diagnostico do frontend quando DEBUG=true, visiveis em
-- Steam -> Millennium -> Logs.

local logger = require("logger")
local millennium = require("millennium")

-- Funcao global exposta ao frontend (callable('LogFront')).
function LogFront(msg)
    logger:info(tostring(msg))
    return true
end

-- ---- ciclo de vida ---------------------------------------------------
local function on_load()
    logger:info("[Game Backlog] backend Lua carregado")
    millennium.ready()
end

local function on_unload()
    logger:info("[Game Backlog] backend descarregado")
end

return {
    on_load = on_load,
    on_unload = on_unload,
}
