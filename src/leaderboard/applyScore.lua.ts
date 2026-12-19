/**
 * Atomically applies one score event to a game board and the global board.
 *
 * KEYS[1] game board, KEYS[2] global board, KEYS[3] set of known game ids
 * ARGV[1] userId, ARGV[2] points, ARGV[3] mode ("set" | "increment"),
 * ARGV[4] tie component, ARGV[5] tie multiplier, ARGV[6] max points,
 * ARGV[7] gameId
 *
 * Returns six strings:
 *   newGamePoints, newGlobalPoints,
 *   oldGameRank, newGameRank, oldGlobalRank, newGlobalRank
 * Ranks are 0-based; an old rank of -1 means the player was not on that board.
 * Returns an error reply starting with "POINTS_LIMIT" when a board would
 * exceed MAX_POINTS, and writes nothing in that case.
 *
 * A member keeps its original timestamp when its points do not change, so a
 * repeated "set" with the same value does not lose tie priority.
 */
export const APPLY_SCORE_LUA = `
local userId = ARGV[1]
local points = tonumber(ARGV[2])
local mode = ARGV[3]
local tie = tonumber(ARGV[4])
local mult = tonumber(ARGV[5])
local maxPoints = tonumber(ARGV[6])
local gameId = ARGV[7]

local function decode(raw)
  if not raw then return nil end
  return math.floor(tonumber(raw) / mult)
end

local function fmt(n) return string.format('%.0f', n) end

local function rankOf(key)
  local r = redis.call('ZREVRANK', key, userId)
  if r == false or r == nil then return -1 end
  return r
end

local oldGame = decode(redis.call('ZSCORE', KEYS[1], userId))
local newGame
if mode == 'set' then
  newGame = points
else
  newGame = (oldGame or 0) + points
end
if newGame > maxPoints then
  return redis.error_reply('POINTS_LIMIT game board would exceed ' .. fmt(maxPoints))
end

local oldGlobal = decode(redis.call('ZSCORE', KEYS[2], userId))
local newGlobal = (oldGlobal or 0) + (newGame - (oldGame or 0))
if newGlobal > maxPoints then
  return redis.error_reply('POINTS_LIMIT global board would exceed ' .. fmt(maxPoints))
end

local oldGameRank = rankOf(KEYS[1])
local oldGlobalRank = rankOf(KEYS[2])

if oldGame == nil or newGame ~= oldGame then
  redis.call('ZADD', KEYS[1], fmt(newGame * mult + tie), userId)
end
if oldGlobal == nil or newGlobal ~= oldGlobal then
  redis.call('ZADD', KEYS[2], fmt(newGlobal * mult + tie), userId)
end
redis.call('SADD', KEYS[3], gameId)

return {
  fmt(newGame), fmt(newGlobal),
  fmt(oldGameRank), fmt(rankOf(KEYS[1])),
  fmt(oldGlobalRank), fmt(rankOf(KEYS[2]))
}
`;
