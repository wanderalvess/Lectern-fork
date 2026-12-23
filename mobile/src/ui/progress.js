// O que gravar do vídeo em andamento. "Concluída" só é ligada aqui (perto do fim), nunca desligada: quem reassiste ou marcou
// à mão não perde o "Assistido". Só o botão do player desmarca, e aí o fim do vídeo não marca de novo (`auto` = false).
export function progressPatch(pos, dur, auto = true) {
  return { pos, dur, ...(auto && dur > 0 && pos / dur > 0.9 ? { done: true } : {}) };
}
