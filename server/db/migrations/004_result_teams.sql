-- The team a player was on, for games played in teams (the quiz). Empty for games where everyone plays for themselves.
ALTER TABLE game_results ADD COLUMN team TEXT;
