# Tab completion for tools/lappu: item names from the Kauppalappu history.
#   lappu pip<Tab>            → lappu Pippurinen\ kinkku
#   lappu milk 2 l, jog<Tab>  → lappu milk 2 l, Jogurtti
# Reads only the cache that every `lappu` run writes (lappu.py, LAPPU_CACHE), so Tab never
# waits for ssh and works offline. No cache yet (lappu never run): no suggestions.
#
# The matching is that of the app's suggestions (logic.js suggestions()): names starting with
# what is typed first, then names with a word starting with it; within each the order of the
# cache (most often, then most recently bought); items on the list and the exactly typed
# name are left out. What is typed is the text after the last ", " (lappu's item separator).
#
# Install: ln -s <this file> ~/.local/share/bash-completion/completions/lappu

# Prints the matching names, one per line, best first. $1 = the item typed so far.
_lappu_ehdotukset() {
    local cache=${LAPPU_CACHE_FILE:-${XDG_CACHE_HOME:-$HOME/.cache}/kauppalappu/history.tsv}
    local max=${2:-20}
    [[ -r $cache ]] || return 0
    local -a words
    read -ra words <<< "$1"
    local p="${words[*]}"
    p=${p,,}
    [[ -n $p ]] || return 0
    local -A on_list=()
    local -a first=() second=()
    local type key name
    while IFS=$'\t' read -r type key name; do
        [[ $type == L ]] && on_list[$key]=1
    done < "$cache"
    while IFS=$'\t' read -r type key name; do
        [[ $type == H && -z ${on_list[$key]+x} && $key != "$p" ]] || continue
        if [[ $key == "$p"* ]]; then
            first+=("$name")
        elif [[ " $key" == *" $p"* ]]; then
            second+=("$name")
        fi
    done < "$cache"
    local -a all=("${first[@]}" "${second[@]}")
    local i
    for ((i = 0; i < ${#all[@]} && i < max; i++)); do
        printf '%s\n' "${all[i]}"
    done
}

_lappu() {
    local line=${COMP_LINE:0:COMP_POINT}
    line=${line#*[[:space:]]}               # the command name
    local item=${line##*,[[:space:]]}       # the item after the last ", "
    item=${item//\\/}                       # completed names are escaped: "Pippurinen\ kinkku"
    # Bash replaces the shell word at the cursor, which may hold several words of a name
    # completed earlier ("Pippurinen\ ki"): a suggestion is the part of the name from the
    # start of that shell word on, so the words typed before it are counted.
    local cur=""
    [[ $line =~ (\\.|[^[:space:]\\])*$ ]] && cur=${BASH_REMATCH[0]//\\/}
    local -a typed in_cur
    read -ra typed <<< "$item"
    read -ra in_cur <<< "$cur"
    local before=$((${#typed[@]} - ${#in_cur[@]}))
    ((before < 0)) && before=0
    COMPREPLY=()
    local name rest
    local -a parts
    while IFS= read -r name; do
        read -ra parts <<< "$name"
        # A match inside a name ("kin" → "Pippurinen kinkku") fits only when it is the first
        # word typed: otherwise the words already typed would not be part of the name.
        if ((before > 0)); then
            local head="${parts[*]:0:before}" had="${typed[*]:0:before}"
            [[ ${head,,} == "${had,,}" ]] || continue
        fi
        rest="${parts[*]:before}"
        COMPREPLY+=("$(printf '%q' "$rest")")
    done < <(_lappu_ehdotukset "$item")
}

complete -o nosort -F _lappu lappu
