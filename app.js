/* =========================================================
   Painel da LOJA (Gestor & Supervisor) — Transferências Clima Rio · SUPABASE
   ========================================================= */
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://dwmijhwfhocfabwmppcc.supabase.co";
const SUPABASE_KEY = "sb_publishable_FqBFg4MmpasHAZ_RNjobYQ_6FqEQyG1";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const LIMITE_ARQUIVO = 500 * 1024;
const ROLES_PERMITIDOS = ["gestor", "supervisor"];

const DIAS_SEMANA = [
  { n: 1, label: "Segunda-feira" }, { n: 2, label: "Terça-feira" },
  { n: 3, label: "Quarta-feira" },  { n: 4, label: "Quinta-feira" },
  { n: 5, label: "Sexta-feira" },   { n: 6, label: "Sábado" },
  { n: 0, label: "Domingo" }
];

let filiais = [];
let vendasCache = {};
let regrasCache = [];
let usuarioAtual = null;

let filtroFilialLoja = "";
let filtroStatusVenda = "";
let buscaVenda = "";
let ajusteVendaId = null;

const evidenciasSelecionadas = {
  venda: [],
  ajuste: []
};

/* ---------- Utilitários ---------- */
function $(id) { return document.getElementById(id); }

function mostrarToast(msg) {
  const toast = $("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add("hidden"), 3200);
}

function nomeLoja(id) {
  const f = filiais.find(x => x.id === id);
  return f ? `${f.id} - ${f.nome}` : id;
}

function filiaisAtivas() {
  return filiais.filter(f => f.ativa !== false);
}

function filiaisDoUsuario() {
  const ativas = filiaisAtivas();
  if (!usuarioAtual) return ativas;
  if (usuarioAtual.role === "supervisor") {
    if (Array.isArray(usuarioAtual.filiais) && usuarioAtual.filiais.length > 0) {
      return ativas.filter(f => usuarioAtual.filiais.includes(f.id));
    }
    return ativas;
  }
  return ativas.filter(f => f.id === usuarioAtual.filial);
}

function diaAtendimentoFilial(filialId) {
  const f = filiais.find(x => x.id === filialId);
  if (!f || f.dia_semana === null || f.dia_semana === undefined) return null;
  const diaObj = DIAS_SEMANA.find(d => d.n === f.dia_semana);
  if (!diaObj) return null;
  const ehHoje = new Date().getDay() === f.dia_semana;
  return { label: diaObj.label, ehHoje };
}

function dataHoraBr(iso) {
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function baixarArquivo(nome, conteudoDataUrl) {
  const a = document.createElement("a");
  a.href = conteudoDataUrl;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function copiarTexto(texto) {
  navigator.clipboard.writeText(texto).then(() => {
    mostrarToast(`Pedido ${texto} copiado!`);
  });
}

/* ---------- Compressão automática de imagens + Leitura ---------- */
function lerArquivoBruto(arquivo) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`Falha ao ler "${arquivo.name}".`));
    reader.readAsDataURL(arquivo);
  });
}

async function processarArquivoEvidencia(arquivo) {
  if (arquivo.type.startsWith("image/")) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(arquivo);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const MAX_DIM = 1400;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`Não foi possível processar a imagem "${arquivo.name}".`));
      };
      img.src = url;
    });
  }

  if (arquivo.size > LIMITE_ARQUIVO) {
    throw new Error(`"${arquivo.name}" excede 500 KB. Exporte um arquivo mais leve.`);
  }
  return lerArquivoBruto(arquivo);
}

function aoSelecionarArquivos(input, chave) {
  const arquivos = [...(input.files || [])];
  arquivos.forEach(arquivo => {
    evidenciasSelecionadas[chave].push({ nome: arquivo.name, arquivo });
  });
  input.value = "";
  renderizarChipsEvidencias(chave);
}

function removerEvidenciaSelecionada(chave, idx) {
  evidenciasSelecionadas[chave].splice(idx, 1);
  renderizarChipsEvidencias(chave);
}

function renderizarChipsEvidencias(chave) {
  const container = $(chave === "venda" ? "lista-evidencias-venda" : "lista-evidencias-ajuste");
  if (!container) return;
  const lista = evidenciasSelecionadas[chave];
  container.innerHTML = lista.map((item, i) => `
    <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-700">
      <i class="fas ${item.arquivo.type.startsWith("image/") ? "fa-image text-blue-600" : "fa-paperclip text-slate-400"}"></i>
      <span class="truncate max-w-[180px]">${escapeHtml(item.nome)}</span>
      <button type="button" onclick="removerEvidenciaSelecionada('${chave}', ${i})" class="text-slate-400 hover:text-red-600 font-bold ml-1">&times;</button>
    </span>`).join("");
}

// Suporte a Ctrl+V (colar print) nos modais de Novo Pedido e Ajuste
document.addEventListener("paste", e => {
  const modalNovoAberto = !$("modal-pedido-avulso")?.classList.contains("hidden");
  const modalAjusteAberto = !$("modal-detalhe")?.classList.contains("hidden") && Boolean(ajusteVendaId);
  if (!modalNovoAberto && !modalAjusteAberto) return;

  const itens = [...(e.clipboardData?.items || [])];
  const imgItem = itens.find(item => item.type.startsWith("image/"));
  if (!imgItem) return;

  const blob = imgItem.getAsFile();
  if (!blob) return;

  const chave = modalNovoAberto ? "venda" : "ajuste";
  const nome = `print-${new Date().toTimeString().slice(0, 8).replace(/:/g, "")}.jpg`;
  const arquivo = new File([blob], nome, { type: blob.type });

  evidenciasSelecionadas[chave].push({ nome, arquivo });
  renderizarChipsEvidencias(chave);
  mostrarToast(`Print "${nome}" anexado!`);
});

/* ---------- Status derivado dos Pedidos Avulsos ---------- */
function ehReenviado(v) {
  return v.status === "pendente" && Array.isArray(v.ajustes) && v.ajustes.length > 0;
}

function statusChaveVenda(v) {
  if (ehReenviado(v)) return "reenviado";
  return v.status;
}

/* =========================================================
   DROPDOWNS CUSTOMIZADOS + FECHAR MODAIS COM ESC / BACKDROP
   ========================================================= */
function toggleDropdown(id) {
  document.querySelectorAll(".custom-dropdown").forEach(drop => {
    const outroId = drop.id.replace("dropdown-", "");
    if (outroId !== id) {
      const l = $("lista-" + outroId);
      const s = drop.querySelector(".seta");
      if (l) l.classList.add("hidden");
      if (s) s.classList.remove("girada");
    }
  });
  const lista = $("lista-" + id);
  const seta = $("dropdown-" + id)?.querySelector(".seta");
  if (lista) lista.classList.toggle("hidden");
  if (seta) seta.classList.toggle("girada");
}

document.addEventListener("click", e => {
  document.querySelectorAll(".custom-dropdown").forEach(drop => {
    if (!drop.contains(e.target)) {
      const id = drop.id.replace("dropdown-", "");
      const l = $("lista-" + id);
      const s = drop.querySelector(".seta");
      if (l) l.classList.add("hidden");
      if (s) s.classList.remove("girada");
    }
  });
});

document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (!$("modal-pedido-avulso").classList.contains("hidden")) fecharModalNovoPedido();
  if (!$("modal-detalhe").classList.contains("hidden")) fecharModalDetalhe();
});

document.querySelectorAll('[id^="modal-"]').forEach(modal => {
  modal.addEventListener("click", e => {
    if (e.target === modal) {
      if (modal.id === "modal-pedido-avulso") fecharModalNovoPedido();
      else if (modal.id === "modal-detalhe") fecharModalDetalhe();
      else modal.classList.add("hidden");
    }
  });
});

function preencherDropdown(id, opcoes, valorAtual, placeholder) {
  const ul = $("opcoes-" + id);
  if (!ul) return;
  ul.innerHTML = "";
  opcoes.forEach(op => {
    const li = document.createElement("li");
    li.innerText = op.texto;
    li.setAttribute("data-value", op.valor);
    const selecionado = String(op.valor) === String(valorAtual ?? "");
    li.className = "px-3 py-2 hover:bg-blue-50 cursor-pointer border-b border-slate-50" +
      (selecionado ? " bg-blue-50 text-blue-700" : "");
    li.addEventListener("click", () => {
      $("texto-" + id).innerText = op.texto;
      $("input-" + id).value = op.valor;
      $("lista-" + id).classList.add("hidden");
      $("dropdown-" + id)?.querySelector(".seta")?.classList.remove("girada");
      $("input-" + id).dispatchEvent(new Event("change", { bubbles: true }));
    });
    ul.appendChild(li);
  });
  const atual = opcoes.find(o => String(o.valor) === String(valorAtual ?? ""));
  if (atual) {
    $("texto-" + id).innerText = atual.texto;
    $("input-" + id).value = atual.valor;
  } else {
    $("texto-" + id).innerText = placeholder || "— Selecione —";
    $("input-" + id).value = "";
  }
}

/* =========================================================
   LOGIN / CADASTRO / LOGOUT (Apenas Gestor & Supervisor)
   ========================================================= */
function alternarAbaAuth(aba) {
  const isLogin = aba === "login";
  $("login-form").classList.toggle("hidden", !isLogin);
  $("cadastro-form").classList.toggle("hidden", isLogin);
  $("tab-auth-login").className = isLogin
    ? "py-1.5 text-xs font-bold rounded bg-white text-slate-900 shadow-sm transition-all"
    : "py-1.5 text-xs font-bold rounded text-slate-500 hover:text-slate-900 transition-all";
  $("tab-auth-cadastro").className = !isLogin
    ? "py-1.5 text-xs font-bold rounded bg-white text-slate-900 shadow-sm transition-all"
    : "py-1.5 text-xs font-bold rounded text-slate-500 hover:text-slate-900 transition-all";
}

async function inicializarDropdownCadastro() {
  const { data } = await supabase.from("filiais").select("*").order("id");
  filiais = data || [];
  preencherDropdown(
    "cad-filial",
    filiaisAtivas().map(f => ({ valor: f.id, texto: `${f.id} - ${f.nome}` })),
    "",
    "— Selecione sua filial —"
  );
}
inicializarDropdownCadastro();

$("cadastro-form").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = $("cad-botao");
  const msg = $("cad-msg");
  const nome = $("cad-nome").value.trim();
  const email = $("cad-email").value.trim();
  const filial = $("input-cad-filial").value;
  const senha = $("cad-senha").value;

  if (!filial) {
    msg.className = "text-xs font-medium text-red-600";
    msg.innerText = "Selecione sua filial.";
    msg.classList.remove("hidden");
    return;
  }

  btn.disabled = true;
  btn.innerText = "Enviando...";
  msg.classList.add("hidden");

  try {
    const { data, error } = await supabase.auth.signUp({ email, password: senha });
    if (error) throw error;
    if (data.user) {
      await supabase.from("usuarios").upsert([{
        id: data.user.id,
        nome,
        email,
        filial,
        role: "pendente"
      }]);
    }
    await supabase.auth.signOut();
    $("cadastro-form").reset();
    $("input-cad-filial").value = "";
    inicializarDropdownCadastro();
    msg.className = "text-xs font-medium text-green-700 bg-green-50 border border-green-200 p-2.5 rounded-md";
    msg.innerText = "Solicitação enviada! Aguarde a aprovação do administrador como Gestor ou Supervisor.";
    msg.classList.remove("hidden");
  } catch (err) {
    msg.className = "text-xs font-medium text-red-600";
    msg.innerText = err.message;
    msg.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.innerText = "Solicitar cadastro";
  }
});

function aplicarPerfilNaInterface(perfil) {
  usuarioAtual = perfil;
  const cargoLabel = perfil.role === "supervisor" ? "Supervisor" : "Gestor";
  $("perfil-nome").innerText = perfil.nome;
  $("perfil-cargo").innerText = perfil.role === "supervisor"
    ? `${cargoLabel} · Multi-filial`
    : `${cargoLabel} · ${nomeLoja(perfil.filial)}`;
  $("perfil-iniciais").innerText = perfil.nome.substring(0, 2).toUpperCase();

  // Mostra filtro de filial apenas para Supervisor
  $("dropdown-filtro-filial-loja").classList.toggle("hidden", perfil.role !== "supervisor");
}

$("login-form").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = $("login-botao");
  btn.innerText = "Verificando...";
  btn.disabled = true;
  $("login-erro").classList.add("hidden");

  const email = $("login-email").value.trim();
  const senha = $("login-senha").value;

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: senha });
    if (error) throw error;

    const { data: perfil, error: erroPerfil } = await supabase
      .from("usuarios")
      .select("*")
      .eq("id", data.user.id)
      .single();

    if (erroPerfil || !perfil) throw new Error("Usuário sem perfil cadastrado. Solicite acesso.");
    if (perfil.role === "pendente") throw new Error("Seu cadastro ainda está aguardando aprovação do administrador.");
    if (!ROLES_PERMITIDOS.includes(perfil.role)) {
      throw new Error("Acesso exclusivo para Gestores e Supervisores de loja.");
    }

    aplicarPerfilNaInterface(perfil);
    $("tela-login").classList.add("hidden");
    $("app").classList.remove("hidden");
    await atualizarTudo();
    iniciarRealtime();
  } catch (err) {
    await supabase.auth.signOut();
    $("login-erro").innerText = err.message.includes("Invalid login")
      ? "E-mail ou senha incorretos."
      : err.message;
    $("login-erro").classList.remove("hidden");
  } finally {
    btn.innerText = "Entrar";
    btn.disabled = false;
  }
});

async function sairDoSistema() {
  await supabase.auth.signOut();
  if (canalRealtime) {
    supabase.removeChannel(canalRealtime);
    canalRealtime = null;
  }
  $("app").classList.add("hidden");
  $("tela-login").classList.remove("hidden");
  $("login-senha").value = "";
}

(async () => {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { data: perfil } = await supabase.from("usuarios").select("*").eq("id", session.user.id).single();
  if (perfil && ROLES_PERMITIDOS.includes(perfil.role)) {
    aplicarPerfilNaInterface(perfil);
    $("tela-login").classList.add("hidden");
    $("app").classList.remove("hidden");
    await atualizarTudo();
    iniciarRealtime();
  } else if (session) {
    await supabase.auth.signOut();
  }
})();

/* =========================================================
   SIDEBAR / ABAS
   ========================================================= */
function toggleSidebarDesktop() {
  const sidebar = $("sidebar");
  const main = $("main-content");
  const icon = $("toggle-icon");
  sidebar.classList.toggle("sidebar-collapsed");
  main.classList.toggle("sidebar-collapsed-margin");
  if (sidebar.classList.contains("sidebar-collapsed")) {
    icon.classList.replace("fa-chevron-left", "fa-chevron-right");
  } else {
    icon.classList.replace("fa-chevron-right", "fa-chevron-left");
  }
}

function toggleMobileMenu() {
  $("sidebar").classList.toggle("-translate-x-full");
  $("sidebar-backdrop").classList.toggle("hidden");
}

function mudarAba(aba) {
  ["inicio", "vendas", "calendario", "sugestoes"].forEach(s => {
    $("secao-" + s).classList.add("hidden");
    const btn = $("btn-aba-" + s);
    btn.classList.remove("border-blue-400", "bg-slate-800", "text-slate-200");
    btn.classList.add("border-transparent", "text-slate-400");
  });
  $("secao-" + aba).classList.remove("hidden");
  const btnAtivo = $("btn-aba-" + aba);
  btnAtivo.classList.remove("border-transparent", "text-slate-400");
  btnAtivo.classList.add("border-blue-400", "bg-slate-800", "text-slate-200");

  const titulos = {
    inicio:    ["Início", "Acompanhe seus pedidos avulsos e solicitações de transferência."],
    vendas:    ["Pedidos Avulsos", "Abra novos pedidos a qualquer momento e acompanhe o retorno da equipe de transferências."],
    calendario:["Calendário", "Dias de atendimento da filial e histórico de envios."],
    sugestoes: ["Sugestões de Transferência", "Disponível em breve."]
  };
  $("titulo-pagina").innerText = titulos[aba][0];
  $("subtitulo-pagina").innerText = titulos[aba][1];

  if (aba === "calendario") renderizarCalendario();
  if (window.innerWidth < 768) toggleMobileMenu();
}

async function atualizarTudo(mostrarAviso = false) {
  await Promise.all([
    carregarFiliais(),
    carregarRegras()
  ]);
  await carregarVendasLoja();
  renderizarFiltros();
  renderizarInicio();
  renderizarVendas();
  if (!$("secao-calendario").classList.contains("hidden")) renderizarCalendario();
  if (mostrarAviso) mostrarToast("Dados atualizados.");
}

/* =========================================================
   DADOS — SUPABASE & REALTIME
   ========================================================= */
async function carregarFiliais() {
  const { data } = await supabase.from("filiais").select("*").order("id");
  filiais = data || [];
}

async function carregarRegras() {
  const { data } = await supabase.from("regras_bloqueio").select("*");
  regrasCache = data || [];
}

async function carregarVendasLoja() {
  const permitidas = filiaisDoUsuario().map(f => f.id);
  let query = supabase
    .from("vendas_casadas")
    .select("*")
    .order("data_envio", { ascending: false });

  if (usuarioAtual.role === "gestor" && usuarioAtual.filial) {
    query = query.or(`loja_id.eq.${usuarioAtual.filial},filial_destino.eq.${usuarioAtual.filial},filial_saida.eq.${usuarioAtual.filial}`);
  }

  const { data } = await query;
  const filtradas = (data || []).filter(v =>
    permitidas.includes(v.loja_id) ||
    permitidas.includes(v.filial_destino) ||
    permitidas.includes(v.filial_saida)
  );

  vendasCache = {};
  filtradas.forEach(v => { vendasCache[v.id] = v; });
  return filtradas;
}

let canalRealtime = null;

function iniciarRealtime() {
  if (canalRealtime) return;
  canalRealtime = supabase.channel("loja-realtime");
  canalRealtime
    .on("postgres_changes", { event: "*", schema: "public", table: "vendas_casadas" }, () => {
      carregarVendasLoja().then(() => {
        renderizarInicio();
        renderizarVendas();
      });
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "filiais" }, () => atualizarTudo())
    .on("postgres_changes", { event: "*", schema: "public", table: "regras_bloqueio" }, () => {
      carregarRegras().then(() => verificarBloqueioRota());
    })
    .subscribe();
}

/* =========================================================
   ABA: INÍCIO (KPIs + Atenção Necessária + Atividade Recente)
   ========================================================= */
function renderizarBannerDiaFilial() {
  const container = $("banner-dia-filial");
  if (!container || !usuarioAtual) return;

  if (usuarioAtual.role === "supervisor") {
    container.innerHTML = `
      <div class="bg-blue-50/70 border border-blue-200 rounded-md px-4 py-3 flex items-center gap-3 text-xs text-blue-900">
        <i class="fas fa-info-circle text-blue-600 text-sm flex-shrink-0"></i>
        <span>Você pode abrir pedidos avulsos <strong>a qualquer momento</strong>. Cada pedido será respondido pela equipe de transferências no <strong>dia de atendimento da respectiva filial</strong>.</span>
      </div>`;
    return;
  }

  const diaInfo = diaAtendimentoFilial(usuarioAtual.filial);
  if (!diaInfo) {
    container.innerHTML = `
      <div class="bg-blue-50/70 border border-blue-200 rounded-md px-4 py-3 flex items-center gap-3 text-xs text-blue-900">
        <i class="fas fa-info-circle text-blue-600 text-sm flex-shrink-0"></i>
        <span>Você pode registrar pedidos avulsos <strong>a qualquer momento</strong>. A equipe de transferências responderá conforme a agenda da sua filial.</span>
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="${diaInfo.ehHoje ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-blue-50/70 border-blue-200 text-blue-900"} border rounded-md px-4 py-3 flex items-center gap-3 text-xs">
      <i class="fas ${diaInfo.ehHoje ? "fa-calendar-check text-emerald-600" : "fa-calendar-day text-blue-600"} text-sm flex-shrink-0"></i>
      <span>
        Pedidos avulsos ficam <strong>sempre abertos</strong> para envio. O dia de resposta da filial <strong>${nomeLoja(usuarioAtual.filial)}</strong> é <strong>${diaInfo.label}</strong>${diaInfo.ehHoje ? " (<strong>hoje!</strong>)" : ""}.
      </span>
    </div>`;
}

function renderizarInicio() {
  renderizarBannerDiaFilial();
  const vendas = Object.values(vendasCache);

  const aguardandoAnalise = vendas.filter(v => v.status === "pendente" && !ehReenviado(v));
  const ajusteSolicitado = vendas.filter(v => v.status === "negado");
  const reenviados = vendas.filter(v => ehReenviado(v));
  const aprovados = vendas.filter(v => v.status === "aprovado");

  // Badge na sidebar para pedidos que precisam de ajuste da loja
  const badgeAjustes = $("badge-menu-ajustes");
  if (badgeAjustes) {
    badgeAjustes.innerText = ajusteSolicitado.length;
    badgeAjustes.classList.toggle("hidden", ajusteSolicitado.length === 0);
  }

  const card = (numero, rotulo, cor, icone) => `
    <div class="bg-white border border-slate-200 rounded-md p-5 border-t-4 ${cor}">
      <div class="flex items-center justify-between mb-2">
        <span class="text-[11px] font-bold text-slate-400 uppercase tracking-wide">${rotulo}</span>
        <i class="fas ${icone} text-slate-300"></i>
      </div>
      <span class="text-3xl font-extrabold text-slate-900">${numero}</span>
    </div>`;

  // Ordem padronizada: Aguardando análise -> Ajuste solicitado -> Reenviados pela loja -> Aprovados
  $("cards-resumo").innerHTML =
    card(aguardandoAnalise.length, "aguardando análise", "border-t-indigo-500", "fa-inbox") +
    card(ajusteSolicitado.length, "ajuste solicitado", "border-t-amber-400", "fa-exclamation-circle") +
    card(reenviados.length, "reenviados pela loja", "border-t-blue-500", "fa-reply") +
    card(aprovados.length, "aprovados", "border-t-green-500", "fa-check-circle");

  renderizarFilaAtencao([...ajusteSolicitado, ...reenviados, ...aguardandoAnalise]);
  renderizarAtividade(vendas);
}

function renderizarFilaAtencao(lista) {
  const container = $("fila-atencao");
  if (!container) return;

  if (lista.length === 0) {
    container.innerHTML = `
      <div class="py-10 text-center">
        <p class="text-sm font-semibold text-slate-500">Nenhum pedido pendente no momento</p>
        <p class="text-xs text-slate-400 mt-0.5">Clique em "Novo pedido avulso" no topo para abrir uma solicitação.</p>
      </div>`;
    return;
  }

  container.innerHTML = `<div class="divide-y divide-slate-100">` + lista.slice(0, 8).map(v => {
    const precisaAjuste = v.status === "negado";
    const itensResumo = resumirItensInline(v.itens);

    return `
      <div onclick="abrirModalDetalheVenda('${v.id}')" class="px-5 py-3.5 ${precisaAjuste ? "bg-amber-50/40 hover:bg-amber-50/80" : "hover:bg-slate-50"} transition-colors cursor-pointer flex items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-bold text-sm text-slate-900">${nomeLoja(v.filial_saida)} <span class="text-slate-400 font-normal">→</span> ${nomeLoja(v.filial_destino)}</span>
            ${usuarioAtual.role === "supervisor" ? `<span class="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">${nomeLoja(v.loja_id)}</span>` : ""}
          </div>
          <p class="text-xs text-slate-500 mt-0.5 truncate">
            ${escapeHtml(v.usuario_nome || nomeLoja(v.loja_id))} · ${dataHoraBr(v.data_envio)}
            ${itensResumo ? `<span class="text-slate-700 font-medium"> · ${itensResumo}</span>` : ""}
            ${precisaAjuste && v.motivo_negacao ? `<span class="text-amber-800 font-medium"> · Ajuste: ${escapeHtml(v.motivo_negacao)}</span>` : ""}
          </p>
        </div>
        <div class="flex items-center gap-3 flex-shrink-0">
          ${badgeVenda(v)}
          ${precisaAjuste
            ? `<span class="bg-amber-500 text-white px-3 py-1 rounded-md text-xs font-semibold">Ajustar agora →</span>`
            : `<i class="fas fa-chevron-right text-slate-300 text-xs"></i>`}
        </div>
      </div>`;
  }).join("") + `</div>`;
}

function renderizarAtividade(vendas) {
  const eventos = [];

  vendas.forEach(v => {
    const rota = `${nomeLoja(v.filial_saida)} → ${nomeLoja(v.filial_destino)}`;
    eventos.push({
      data: v.data_envio,
      autor: v.usuario_nome || nomeLoja(v.loja_id),
      acao: "abriu pedido avulso",
      alvo: rota,
      badge: "Novo pedido",
      corBadge: "text-indigo-700 bg-indigo-50",
      onclick: `abrirModalDetalheVenda('${v.id}')`
    });

    const hist = Array.isArray(v.historico_respostas) ? v.historico_respostas : [];
    if (hist.length > 0) {
      hist.forEach(h => {
        const mapaResp = {
          aprovado:          { acao: "aprovou o pedido",    badge: "Aprovado",          cor: "text-green-700 bg-green-50" },
          negado:            { acao: "solicitou ajuste em", badge: "Ajuste solicitado", cor: "text-amber-700 bg-amber-50" },
          negado_permanente: { acao: "recusou o pedido",    badge: "Recusado",          cor: "text-red-700 bg-red-50" }
        };
        const info = mapaResp[h.tipo] || mapaResp.negado;
        eventos.push({
          data: h.data,
          autor: h.por || "Equipe Transferência",
          acao: info.acao,
          alvo: rota,
          badge: info.badge,
          corBadge: info.cor,
          onclick: `abrirModalDetalheVenda('${v.id}')`
        });
      });
    } else if (v.data_resposta && v.status !== "pendente") {
      const isAprov = v.status === "aprovado";
      const isRecus = v.status === "negado_permanente";
      eventos.push({
        data: v.data_resposta,
        autor: v.respondido_por || "Equipe Transferência",
        acao: isAprov ? "aprovou o pedido" : isRecus ? "recusou o pedido" : "solicitou ajuste em",
        alvo: rota,
        badge: isAprov ? "Aprovado" : isRecus ? "Recusado" : "Ajuste solicitado",
        corBadge: isAprov ? "text-green-700 bg-green-50" : isRecus ? "text-red-700 bg-red-50" : "text-amber-700 bg-amber-50",
        onclick: `abrirModalDetalheVenda('${v.id}')`
      });
    }

    const ajustes = Array.isArray(v.ajustes) ? v.ajustes : [];
    ajustes.forEach(a => {
      eventos.push({
        data: a.data,
        autor: a.por || v.usuario_nome || nomeLoja(v.loja_id),
        acao: "reenviou ajuste em",
        alvo: rota,
        badge: "Reenviado",
        corBadge: "text-blue-700 bg-blue-50",
        onclick: `abrirModalDetalheVenda('${v.id}')`
      });
    });
  });

  const recentes = eventos
    .filter(e => e.data)
    .sort((a, b) => new Date(b.data) - new Date(a.data))
    .slice(0, 8);

  if (recentes.length === 0) {
    $("atividade-recente").innerHTML =
      '<p class="py-8 text-center text-slate-400 italic text-sm">Nenhuma atividade registrada ainda.</p>';
    return;
  }

  $("atividade-recente").innerHTML = `<div class="divide-y divide-slate-100">` + recentes.map(ev => `
    <div onclick="${ev.onclick}" class="flex justify-between items-center gap-3 py-3 hover:bg-slate-50 px-2 -mx-2 rounded-md cursor-pointer transition-colors">
      <div class="min-w-0 text-xs text-slate-600 truncate">
        <strong class="text-slate-900 font-bold">${escapeHtml(ev.autor)}</strong>
        <span class="text-slate-500"> ${ev.acao} </span>
        <strong class="text-slate-800 font-semibold">${escapeHtml(ev.alvo)}</strong>
        <span class="text-slate-400 ml-1.5">· ${dataHoraBr(ev.data)}</span>
      </div>
      <span class="text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap flex-shrink-0 ${ev.corBadge}">
        ${ev.badge}
      </span>
    </div>`).join("") + `</div>`;
}

/* =========================================================
   FILTROS E BADGES PADRONIZADOS
   ========================================================= */
function renderizarFiltros() {
  if (usuarioAtual?.role === "supervisor") {
    const opsFiliais = [
      { valor: "", texto: "Todas as filiais" },
      ...filiaisDoUsuario().map(f => ({ valor: f.id, texto: nomeLoja(f.id) }))
    ];
    preencherDropdown("filtro-filial-loja", opsFiliais, filtroFilialLoja);
  }

  preencherDropdown("filtro-status-venda", [
    { valor: "", texto: "Todas as situações" },
    { valor: "pendente", texto: "Aguardando análise" },
    { valor: "negado", texto: "Ajuste solicitado" },
    { valor: "reenviado", texto: "Reenviado pela loja" },
    { valor: "aprovado", texto: "Aprovado" },
    { valor: "negado_permanente", texto: "Recusado" }
  ], filtroStatusVenda);
}

document.addEventListener("change", e => {
  const alvo = e.target;
  if (!alvo.id) return;

  if (alvo.id === "input-filtro-status-venda") {
    filtroStatusVenda = alvo.value;
    renderizarVendas();
  } else if (alvo.id === "input-filtro-filial-loja") {
    filtroFilialLoja = alvo.value;
    renderizarVendas();
  } else if (alvo.id === "input-venda-loja") {
    atualizarAvisoDiaModal(alvo.value);
    if (alvo.value) {
      preencherDropdown(
        "venda-destino",
        filiaisAtivas().map(f => ({ valor: f.id, texto: nomeLoja(f.id) })),
        alvo.value
      );
    }
    verificarBloqueioRota();
  } else if (alvo.id === "input-venda-saida" || alvo.id === "input-venda-destino") {
    verificarBloqueioRota();
  }
});

function badgeVenda(v) {
  if (v.status === "aprovado")
    return `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-green-700 bg-green-50 px-2.5 py-1 rounded-full whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-green-600"></span>Aprovado</span>`;
  if (v.status === "negado_permanente")
    return `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-red-700 bg-red-50 px-2.5 py-1 rounded-full whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-red-600"></span>Recusado</span>`;
  if (v.status === "negado")
    return `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-full whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span>Ajuste solicitado</span>`;
  if (ehReenviado(v))
    return `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-full whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-blue-600"></span>Reenviado pela loja</span>`;
  return `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-indigo-600"></span>Aguardando análise</span>`;
}

function resumirItensInline(itens) {
  if (!Array.isArray(itens) || itens.length === 0) return "";
  const primeiro = itens[0];
  const base = `SKU ${escapeHtml(primeiro.sku)} (${escapeHtml(primeiro.qtd)} un.)${primeiro.pv ? ` · PV ${escapeHtml(primeiro.pv)}` : ""}`;
  return itens.length > 1 ? `${base} +${itens.length - 1}` : base;
}

/* =========================================================
   MODAL: NOVO PEDIDO AVULSO (Aberto 24/7 + Itens + Regras)
   ========================================================= */
function atualizarAvisoDiaModal(filialId) {
  const box = $("aviso-dia-modal");
  if (!box) return;
  const diaInfo = filialId ? diaAtendimentoFilial(filialId) : null;

  if (!diaInfo) {
    box.innerHTML = `
      <div class="bg-blue-50 border border-blue-200 rounded-md px-3.5 py-2.5 text-xs text-blue-900 flex items-center gap-2">
        <i class="fas fa-info-circle text-blue-600"></i>
        <span>Seu pedido será enviado agora e respondido pela equipe de transferências no <strong>dia de atendimento da filial</strong>.</span>
      </div>`;
    return;
  }

  box.innerHTML = `
    <div class="${diaInfo.ehHoje ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-blue-50 border-blue-200 text-blue-900"} border rounded-md px-3.5 py-2.5 text-xs flex items-center gap-2">
      <i class="fas ${diaInfo.ehHoje ? "fa-calendar-check text-emerald-600" : "fa-calendar-day text-blue-600"}"></i>
      <span>Você pode registrar este pedido agora. Ele será respondido no dia de atendimento da filial: <strong>${diaInfo.label}</strong>${diaInfo.ehHoje ? " (<strong>hoje</strong>)" : ""}.</span>
    </div>`;
}

function adicionarLinhaItemVenda(sku = "", qtd = "", pv = "") {
  const container = $("venda-itens-linhas");
  if (!container) return;
  const linha = document.createElement("div");
  linha.className = "grid grid-cols-[1.4fr_0.7fr_1fr_auto] gap-2 items-center";
  linha.innerHTML = `
    <input type="text" placeholder="SKU / Código *" value="${escapeHtml(sku)}" required
           class="item-sku bg-white border border-slate-300 rounded-md p-2 text-xs font-mono font-bold text-slate-800 outline-none focus:border-blue-500">
    <input type="number" min="1" placeholder="Qtd *" value="${escapeHtml(qtd)}" required
           class="item-qtd bg-white border border-slate-300 rounded-md p-2 text-xs font-bold text-slate-800 outline-none focus:border-blue-500">
    <input type="text" placeholder="PV da venda (opcional)" value="${escapeHtml(pv)}"
           class="item-pv bg-white border border-slate-300 rounded-md p-2 text-xs font-mono text-slate-700 outline-none focus:border-blue-500">
    <button type="button" onclick="removerLinhaItemVenda(this)" title="Remover item"
            class="text-slate-400 hover:text-red-500 text-base leading-none px-1 transition-colors">&times;</button>`;
  container.appendChild(linha);
}

function removerLinhaItemVenda(btn) {
  const container = $("venda-itens-linhas");
  if (container.children.length <= 1) {
    mostrarToast("O pedido precisa ter pelo menos 1 item.");
    return;
  }
  btn.closest("div").remove();
}

function verificarBloqueioRota() {
  const saida = $("input-venda-saida")?.value;
  const destino = $("input-venda-destino")?.value;
  const aviso = $("aviso-bloqueio");
  const btn = $("btn-enviar-venda");
  if (!aviso || !btn) return false;

  if (!saida || !destino) {
    aviso.classList.add("hidden");
    btn.disabled = false;
    return false;
  }

  if (saida === destino) {
    $("texto-aviso-bloqueio").innerHTML = "A filial de saída e a filial de destino não podem ser iguais.";
    aviso.classList.remove("hidden");
    btn.disabled = true;
    return true;
  }

  const regra = regrasCache.find(r => r.filial_saida === saida && r.filial_destino === destino);
  if (regra) {
    $("texto-aviso-bloqueio").innerHTML = `Transferência bloqueada entre <strong>${nomeLoja(saida)}</strong> e <strong>${nomeLoja(destino)}</strong>.${regra.motivo ? ` Motivo: ${escapeHtml(regra.motivo)}` : ""}`;
    aviso.classList.remove("hidden");
    btn.disabled = true;
    return true;
  }

  aviso.classList.add("hidden");
  btn.disabled = false;
  return false;
}

function abrirModalNovoPedido() {
  $("form-venda").reset();
  evidenciasSelecionadas.venda = [];
  renderizarChipsEvidencias("venda");
  $("msg-form-venda").classList.add("hidden");
  $("aviso-bloqueio").classList.add("hidden");
  $("btn-enviar-venda").disabled = false;

  const ativas = filiaisAtivas();
  const opsTodas = ativas.map(f => ({ valor: f.id, texto: nomeLoja(f.id) }));

  if (usuarioAtual.role === "supervisor") {
    $("bloco-filial-solicitante").classList.remove("hidden");
    const minhas = filiaisDoUsuario().map(f => ({ valor: f.id, texto: nomeLoja(f.id) }));
    const padrao = usuarioAtual.filial || (minhas[0]?.valor || "");
    preencherDropdown("venda-loja", minhas, padrao, "— Selecione a filial —");
    preencherDropdown("venda-destino", opsTodas, padrao, "— Selecione o destino —");
    atualizarAvisoDiaModal(padrao);
  } else {
    $("bloco-filial-solicitante").classList.add("hidden");
    $("input-venda-loja").value = usuarioAtual.filial;
    preencherDropdown("venda-destino", opsTodas, usuarioAtual.filial, "— Selecione o destino —");
    atualizarAvisoDiaModal(usuarioAtual.filial);
  }

  preencherDropdown("venda-saida", opsTodas, "", "— Selecione a saída —");

  $("venda-itens-linhas").innerHTML = "";
  adicionarLinhaItemVenda();

  $("modal-pedido-avulso").classList.remove("hidden");
}

function fecharModalNovoPedido() {
  $("modal-pedido-avulso").classList.add("hidden");
}

$("form-venda").addEventListener("submit", async e => {
  e.preventDefault();
  const msg = $("msg-form-venda");
  msg.classList.add("hidden");

  const lojaId = usuarioAtual.role === "supervisor"
    ? $("input-venda-loja").value
    : usuarioAtual.filial;
  const saida = $("input-venda-saida").value;
  const destino = $("input-venda-destino").value;
  const obs = $("venda-obs").value.trim();

  if (!lojaId) {
    msg.innerText = "Selecione a filial solicitante.";
    msg.classList.remove("hidden");
    return;
  }
  if (!saida || !destino) {
    msg.innerText = "Selecione a filial de saída e a filial de destino.";
    msg.classList.remove("hidden");
    return;
  }
  if (verificarBloqueioRota()) return;

  const linhasItens = [...document.querySelectorAll("#venda-itens-linhas > div")];
  const itens = linhasItens.map(l => ({
    sku: l.querySelector(".item-sku").value.trim().toUpperCase(),
    qtd: parseInt(l.querySelector(".item-qtd").value, 10) || 0,
    pv: l.querySelector(".item-pv").value.trim()
  })).filter(it => it.sku && it.qtd > 0);

  if (itens.length === 0) {
    msg.innerText = "Informe ao menos 1 item com SKU e quantidade válida.";
    msg.classList.remove("hidden");
    return;
  }
  if (!obs) {
    msg.innerText = "Preencha a observação do pedido.";
    msg.classList.remove("hidden");
    return;
  }

  const btn = $("btn-enviar-venda");
  btn.disabled = true;
  btn.innerText = "Enviando...";

  try {
    const evidencias = [];
    for (const sel of evidenciasSelecionadas.venda) {
      const conteudo = await processarArquivoEvidencia(sel.arquivo);
      evidencias.push({ nome: sel.nome, conteudo });
    }

    const { error } = await supabase.from("vendas_casadas").insert([{
      loja_id: lojaId,
      usuario_id: usuarioAtual.id,
      usuario_nome: usuarioAtual.nome,
      filial_saida: saida,
      filial_destino: destino,
      itens,
      obs,
      evidencias,
      status: "pendente",
      historico_respostas: [],
      ajustes: []
    }]);
    if (error) throw error;

    fecharModalNovoPedido();
    await carregarVendasLoja();
    renderizarInicio();
    renderizarVendas();
    mostrarToast("Pedido avulso enviado com sucesso!");
  } catch (err) {
    msg.innerText = err.message;
    msg.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fas fa-paper-plane mr-2"></i> Enviar pedido avulso';
  }
});

/* =========================================================
   CARD UNIFICADO DE CONVERSA + RESPOSTA DE AJUSTE
   ========================================================= */
function fecharModalDetalhe() {
  $("modal-detalhe").classList.add("hidden");
  ajusteVendaId = null;
  evidenciasSelecionadas.ajuste = [];
}

function renderizarTabelaItens(itens) {
  if (!Array.isArray(itens) || itens.length === 0) return "";
  return `
    <div class="mb-5 border border-slate-200 rounded-md overflow-hidden">
      <div class="bg-slate-50 px-3 py-1.5 border-b border-slate-200 flex items-center justify-between">
        <span class="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">
          <i class="fas fa-barcode mr-1 text-slate-400"></i> Itens solicitados (${itens.length})
        </span>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="border-b border-slate-100 text-[10px] font-bold uppercase text-slate-400 bg-white">
              <th class="py-1.5 px-3">SKU / Produto</th>
              <th class="py-1.5 px-3 w-20">Qtd</th>
              <th class="py-1.5 px-3 w-32">PV da Venda</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100 bg-white">
            ${itens.map(it => `
              <tr>
                <td class="py-2 px-3 font-mono font-bold text-slate-800">${escapeHtml(it.sku || "—")}</td>
                <td class="py-2 px-3 font-bold text-slate-700">${escapeHtml(it.qtd || "—")}</td>
                <td class="py-2 px-3 font-mono text-slate-600">${it.pv ? escapeHtml(it.pv) : '<span class="text-slate-300 font-sans italic">Não informado</span>'}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>`;
}

function renderizarTimelineConversa(v) {
  const evidenciasIniciais = (Array.isArray(v.evidencias) && v.evidencias.length)
    ? v.evidencias
    : (v.arquivo_nome ? [{ nome: v.arquivo_nome, conteudo: v.arquivo_conteudo }] : []);

  const historico = Array.isArray(v.historico_respostas) ? v.historico_respostas : [];
  const ajustesLista = Array.isArray(v.ajustes) ? v.ajustes : [];

  let respostasNormalizadas = [...historico];
  if (respostasNormalizadas.length === 0) {
    if (v.status === "aprovado") {
      respostasNormalizadas.push({
        tipo: "aprovado",
        pedidos: Array.isArray(v.pedidos) ? v.pedidos : [],
        data: v.data_resposta || v.data_envio,
        por: v.respondido_por || "Equipe Transferência"
      });
    } else if (v.status === "negado" || v.status === "negado_permanente") {
      respostasNormalizadas.push({
        tipo: v.status,
        motivo: v.motivo_negacao || "",
        data: v.data_resposta || v.data_envio,
        por: v.respondido_por || "Equipe Transferência"
      });
    }
  }

  const eventos = [
    {
      data: v.data_envio,
      autor: v.usuario_nome || nomeLoja(v.loja_id),
      badge: "Pedido enviado",
      corPonto: "bg-slate-700",
      corBadge: "bg-slate-100 text-slate-700 border-slate-300",
      texto: v.obs,
      evidencias: evidenciasIniciais,
      tipoEvidencia: "inicial"
    },
    ...respostasNormalizadas.map(h => ({
      data: h.data,
      autor: h.por || "Equipe Transferência",
      badge: h.tipo === "aprovado" ? "Aprovado" : h.tipo === "negado_permanente" ? "Recusado" : "Ajuste solicitado",
      corPonto: h.tipo === "aprovado" ? "bg-green-600" : h.tipo === "negado_permanente" ? "bg-red-600" : "bg-amber-500",
      corBadge: h.tipo === "aprovado"
        ? "bg-green-50 text-green-700 border-green-200"
        : h.tipo === "negado_permanente"
          ? "bg-red-50 text-red-700 border-red-200"
          : "bg-amber-50 text-amber-700 border-amber-200",
      texto: h.motivo || null,
      pedidos: h.pedidos || []
    })),
    ...ajustesLista.map(a => ({
      data: a.data,
      autor: a.por || v.usuario_nome || "Loja",
      badge: "Ajuste enviado",
      corPonto: "bg-blue-600",
      corBadge: "bg-blue-50 text-blue-700 border-blue-200",
      texto: a.obs || null,
      evidencias: a.evidencias || [],
      tipoEvidencia: "ajuste",
      dataAjuste: a.data
    }))
  ].sort((a, b) => new Date(a.data) - new Date(b.data));

  const timelineHtml = eventos.map((ev, idx) => {
    const ultimo = idx === eventos.length - 1;

    const anexosHtml = (ev.evidencias || []).length ? `
      <div class="flex flex-wrap gap-1.5 mt-2">
        ${ev.evidencias.map((arq, i) => {
          const fnDownload = ev.tipoEvidencia === "inicial"
            ? `baixarEvidenciaVenda('${v.id}', ${i})`
            : `baixarEvidenciaAjuste('${v.id}', ${JSON.stringify(ev.dataAjuste)}, ${i})`;
          return `
            <a href="#" onclick='event.preventDefault(); ${fnDownload}'
               class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-[11px] font-semibold text-slate-700 hover:text-blue-700 transition-colors">
              <i class="fas fa-paperclip text-slate-400"></i>
              <span class="truncate max-w-[220px]">${escapeHtml(arq.nome)}</span>
            </a>`;
        }).join("")}
      </div>` : "";

    const pedidosHtml = (ev.pedidos || []).length ? `
      <div class="mt-2 space-y-1.5">
        ${ev.pedidos.map(p => `
          <div class="flex items-center justify-between gap-2 bg-green-50/70 border border-green-200 rounded-md px-2.5 py-1.5">
            <div class="text-xs text-green-900 truncate">
              <span class="font-mono font-bold">${escapeHtml(p.numero)}</span>
              ${p.obs ? `<span class="text-green-700 ml-1.5">— ${escapeHtml(p.obs)}</span>` : ""}
            </div>
            <button type="button" onclick="copiarTexto('${escapeHtml(p.numero)}')"
                    class="text-[10px] font-bold uppercase tracking-wide text-green-700 hover:text-green-900 bg-white border border-green-200 px-2 py-0.5 rounded flex-shrink-0">
              <i class="fas fa-copy mr-1"></i>Copiar
            </button>
          </div>`).join("")}
      </div>` : "";

    return `
      <div class="relative pl-6 ${ultimo ? "" : "pb-5"}">
        ${ultimo ? "" : `<span class="absolute left-[5px] top-3 bottom-0 w-[2px] bg-slate-200"></span>`}
        <span class="absolute left-0 top-1.5 w-3 h-3 rounded-full ${ev.corPonto} ring-4 ring-white"></span>

        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded border ${ev.corBadge}">
            ${ev.badge}
          </span>
          <span class="text-xs font-bold text-slate-900">${escapeHtml(ev.autor)}</span>
          <span class="text-[11px] text-slate-400">· ${dataHoraBr(ev.data)}</span>
        </div>

        ${ev.texto ? `<p class="text-xs text-slate-600 mt-1.5 leading-relaxed whitespace-pre-line">${escapeHtml(ev.texto)}</p>` : ""}
        ${anexosHtml}
        ${pedidosHtml}
      </div>`;
  }).join("");

  return `
    ${renderizarTabelaItens(v.itens)}
    <div class="py-1">${timelineHtml}</div>
  `;
}

function abrirModalDetalheVenda(id) {
  const v = vendasCache[id];
  if (!v) return;

  const precisaAjuste = v.status === "negado";
  ajusteVendaId = precisaAjuste ? id : null;
  evidenciasSelecionadas.ajuste = [];

  const box = $("modal-detalhe-box");
  const diaInfo = diaAtendimentoFilial(v.loja_id);

  // Cabeçalho full-width com X isolado
  const headerModal = `
    <div class="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 mb-5">
      <div class="min-w-0">
        <div class="flex items-center gap-2.5 flex-wrap">
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
            ${nomeLoja(v.filial_saida)} <span class="text-slate-400 mx-1">→</span> ${nomeLoja(v.filial_destino)}
          </h2>
          ${badgeVenda(v)}
        </div>
        <p class="text-xs text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap">
          <span>Solicitado por <strong class="text-slate-700">${escapeHtml(v.usuario_nome || nomeLoja(v.loja_id))}</strong></span>
          <span>· Origem: <strong class="text-slate-700">${nomeLoja(v.loja_id)}</strong></span>
          ${diaInfo ? `<span>· Atendimento: <strong class="${diaInfo.ehHoje ? "text-emerald-700" : "text-slate-700"}">${diaInfo.label}${diaInfo.ehHoje ? " (Hoje)" : ""}</strong></span>` : ""}
        </p>
      </div>
      <button type="button" onclick="fecharModalDetalhe()" title="Fechar (ESC)"
              class="z-20 w-8 h-8 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors text-xl font-medium leading-none flex-shrink-0 outline-none">
        &times;
      </button>
    </div>`;

  if (precisaAjuste) {
    box.classList.remove("max-w-2xl");
    box.classList.add("max-w-4xl");

    $("modal-detalhe-conteudo").innerHTML = `
      ${headerModal}
      <div class="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-6 items-start">
        <!-- Coluna Esquerda: Histórico da conversa -->
        <div class="min-w-0">
          ${renderizarTimelineConversa(v)}
        </div>

        <!-- Coluna Direita: Responder e Reenviar Ajuste -->
        <div class="bg-amber-50/50 border border-amber-200 rounded-md p-4 lg:sticky lg:top-0 space-y-3">
          <div class="flex items-center gap-2 text-amber-800">
            <i class="fas fa-reply"></i>
            <p class="text-xs font-extrabold uppercase tracking-wide">Responder e reenviar ajuste</p>
          </div>
          <p class="text-[11px] text-amber-900/80 leading-relaxed">
            Envie a correção ou o anexo solicitado pela equipe de transferências. O pedido voltará para análise.
          </p>

          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Mensagem / explicação <span class="text-red-500">*</span></label>
            <textarea id="input-ajuste-obs" rows="4" placeholder="Descreva o ajuste realizado..."
                      class="w-full bg-white border border-slate-300 rounded-md p-2.5 text-sm outline-none focus:border-blue-600"></textarea>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-[11px] font-semibold text-slate-600">Anexar evidência</label>
              <span class="text-[10px] font-semibold text-blue-700 bg-white border border-blue-200 px-1.5 py-0.5 rounded">Ctrl+V</span>
            </div>
            <label class="flex items-center justify-center gap-2 border border-dashed border-slate-300 hover:border-blue-400 bg-white rounded-md p-2.5 cursor-pointer transition-colors">
              <i class="fas fa-paperclip text-slate-400 text-xs"></i>
              <span class="text-xs font-semibold text-slate-600">Selecionar arquivo ou colar print</span>
              <input type="file" multiple accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp" class="hidden" onchange="aoSelecionarArquivos(this, 'ajuste')">
            </label>
            <div id="lista-evidencias-ajuste" class="flex flex-wrap gap-1.5 mt-2"></div>
          </div>

          <p id="msg-ajuste-loja" class="text-xs text-red-600 font-medium hidden"></p>

          <button type="button" onclick="confirmarAjusteLoja()" id="btn-enviar-ajuste"
                  class="w-full bg-blue-700 hover:bg-blue-800 text-white font-bold py-2.5 rounded-md uppercase text-xs tracking-wider transition-colors">
            <i class="fas fa-paper-plane mr-1"></i> Reenviar para análise
          </button>
        </div>
      </div>`;
  } else {
    box.classList.remove("max-w-4xl");
    box.classList.add("max-w-2xl");

    const avisoStatus = v.status === "pendente"
      ? `<div class="mt-4 bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5 text-xs text-slate-600 flex items-center gap-2">
           <i class="fas fa-clock text-indigo-500"></i>
           <span>Aguardando análise da equipe de transferências${diaInfo ? ` (atendimento da filial: <strong>${diaInfo.label}</strong>)` : ""}.</span>
         </div>`
      : "";

    $("modal-detalhe-conteudo").innerHTML = `
      ${headerModal}
      ${renderizarTimelineConversa(v)}
      ${avisoStatus}
    `;
  }

  $("modal-detalhe").classList.remove("hidden");
}

async function confirmarAjusteLoja() {
  if (!ajusteVendaId) return;
  const obs = $("input-ajuste-obs").value.trim();
  const msg = $("msg-ajuste-loja");
  if (!obs) {
    msg.innerText = "Descreva o ajuste realizado antes de reenviar.";
    msg.classList.remove("hidden");
    return;
  }

  const btn = $("btn-enviar-ajuste");
  btn.disabled = true;
  btn.innerText = "Reenviando...";

  try {
    const evidencias = [];
    for (const sel of evidenciasSelecionadas.ajuste) {
      const conteudo = await processarArquivoEvidencia(sel.arquivo);
      evidencias.push({ nome: sel.nome, conteudo });
    }

    const v = vendasCache[ajusteVendaId];
    const agora = new Date().toISOString();
    const ajustesAtualizados = [
      ...(Array.isArray(v?.ajustes) ? v.ajustes : []),
      {
        obs,
        evidencias,
        data: agora,
        por: usuarioAtual.nome
      }
    ];

    const { error } = await supabase.from("vendas_casadas")
      .update({
        status: "pendente",
        ajustes: ajustesAtualizados
      })
      .eq("id", ajusteVendaId);
    if (error) throw error;

    fecharModalDetalhe();
    await carregarVendasLoja();
    renderizarInicio();
    renderizarVendas();
    mostrarToast("Ajuste reenviado para a equipe de transferências!");
  } catch (err) {
    msg.innerText = "Erro: " + err.message;
    msg.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fas fa-paper-plane mr-1"></i> Reenviar para análise';
  }
}

/* Downloads de evidências */
function baixarEvidenciaVenda(vendaId, i) {
  const v = vendasCache[vendaId];
  if (!v) return;
  const lista = (Array.isArray(v.evidencias) && v.evidencias.length)
    ? v.evidencias
    : (v.arquivo_nome ? [{ nome: v.arquivo_nome, conteudo: v.arquivo_conteudo }] : []);
  if (lista[i]) baixarArquivo(lista[i].nome, lista[i].conteudo);
}

function baixarEvidenciaAjuste(vendaId, dataAjuste, i) {
  const v = vendasCache[vendaId];
  if (!v || !Array.isArray(v.ajustes)) return;
  const ajuste = v.ajustes.find(a => a.data === dataAjuste);
  if (ajuste?.evidencias?.[i]) {
    baixarArquivo(ajuste.evidencias[i].nome, ajuste.evidencias[i].conteudo);
  }
}

/* =========================================================
   ABA: PEDIDOS AVULSOS — LISTA LIMPA E ESCANEÁVEL
   ========================================================= */
function filtrarBuscaVendas(texto) {
  buscaVenda = texto.trim().toLowerCase();
  renderizarVendas();
}

function renderizarVendas() {
  let lista = Object.values(vendasCache)
    .sort((a, b) => new Date(b.data_envio) - new Date(a.data_envio));

  if (filtroFilialLoja) {
    lista = lista.filter(v =>
      v.loja_id === filtroFilialLoja || v.filial_destino === filtroFilialLoja || v.filial_saida === filtroFilialLoja
    );
  }

  if (filtroStatusVenda) {
    lista = lista.filter(v => statusChaveVenda(v) === filtroStatusVenda);
  }

  if (buscaVenda) {
    lista = lista.filter(v => {
      const textoItens = Array.isArray(v.itens)
        ? v.itens.map(it => `${it.sku || ""} ${it.pv || ""}`).join(" ")
        : "";
      const textoPedidos = Array.isArray(v.pedidos)
        ? v.pedidos.map(p => `${p.numero || ""} ${p.obs || ""}`).join(" ")
        : "";
      const alvo = [
        v.usuario_nome,
        nomeLoja(v.loja_id),
        nomeLoja(v.filial_saida),
        nomeLoja(v.filial_destino),
        v.obs,
        textoItens,
        textoPedidos
      ].join(" ").toLowerCase();
      return alvo.includes(buscaVenda);
    });
  }

  const contador = $("contador-vendas");
  if (contador) contador.innerText = lista.length;

  const container = $("lista-vendas");
  if (!container) return;

  if (lista.length === 0) {
    const temFiltro = filtroFilialLoja || filtroStatusVenda || buscaVenda;
    container.innerHTML = `<p class="py-12 text-center text-slate-400 italic text-sm">${temFiltro ? "Nenhum pedido avulso encontrado para este filtro." : "Nenhum pedido avulso enviado ainda."}</p>`;
    return;
  }

  container.innerHTML = lista.map(v => {
    const ch = statusChaveVenda(v);
    const precisaAjuste = ch === "negado";
    const itensResumo = resumirItensInline(v.itens);
    const pedidos = Array.isArray(v.pedidos) ? v.pedidos : [];

    let detalheSecundario = "";
    if (ch === "aprovado" && pedidos.length) {
      detalheSecundario = `
        <span class="inline-flex items-center gap-1.5 flex-wrap">
          ${pedidos.map(p => `
            <button type="button" onclick="event.stopPropagation(); copiarTexto('${escapeHtml(p.numero)}')" title="Copiar nº do pedido"
                    class="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-slate-700 bg-slate-100 hover:bg-green-50 hover:text-green-700 px-2 py-0.5 rounded transition-colors">
              #${escapeHtml(p.numero)} <i class="fas fa-copy text-[9px] opacity-60"></i>
            </button>`).join("")}
        </span>`;
    } else if ((ch === "negado" || ch === "negado_permanente") && v.motivo_negacao) {
      detalheSecundario = `<span class="${ch === "negado" ? "text-amber-800 font-medium" : "text-slate-500"} truncate">· ${ch === "negado" ? "Ajuste" : "Motivo"}: ${escapeHtml(v.motivo_negacao)}</span>`;
    }

    return `
      <div onclick="abrirModalDetalheVenda('${v.id}')"
           class="px-5 py-3.5 ${precisaAjuste ? "bg-amber-50/40 hover:bg-amber-50/80" : "hover:bg-slate-50/90"} transition-colors cursor-pointer flex items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-bold text-sm text-slate-900">${nomeLoja(v.filial_saida)} <span class="text-slate-400 font-normal">→</span> ${nomeLoja(v.filial_destino)}</span>
            ${usuarioAtual.role === "supervisor" ? `<span class="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">${nomeLoja(v.loja_id)}</span>` : ""}
          </div>

          <div class="flex items-center gap-2 flex-wrap text-xs text-slate-500 mt-1">
            <span>${escapeHtml(v.usuario_nome || nomeLoja(v.loja_id))} · ${dataHoraBr(v.data_envio)}</span>
            ${itensResumo ? `<span class="text-slate-700 font-medium">· ${itensResumo}</span>` : ""}
            ${detalheSecundario}
          </div>
        </div>

        <div class="flex items-center gap-3 flex-shrink-0">
          ${badgeVenda(v)}
          ${precisaAjuste
            ? `<span class="bg-amber-500 hover:bg-amber-600 text-white px-3 py-1.5 rounded-md text-xs font-semibold transition-colors">Responder</span>`
            : `<i class="fas fa-chevron-right text-slate-300 text-xs"></i>`}
        </div>
      </div>`;
  }).join("");
}

/* =========================================================
   ABA: CALENDÁRIO DA LOJA
   ========================================================= */
let calAno = new Date().getFullYear();
let calMes = new Date().getMonth();

const NOMES_MESES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];

function mudarMes(delta) {
  calMes += delta;
  if (calMes < 0) { calMes = 11; calAno--; }
  if (calMes > 11) { calMes = 0; calAno++; }
  renderizarCalendario();
}

function dataDevidaFilial(f, date) {
  if (f.dia_semana === null || f.dia_semana === undefined) return false;
  if (date.getDay() !== f.dia_semana) return false;
  if (f.ciclo_inicio) {
    const DIA = 86400000;
    const inicio = new Date(f.ciclo_inicio + "T00:00:00");
    const d = new Date(date); d.setHours(0, 0, 0, 0);
    const diff = Math.round((d.getTime() - inicio.getTime()) / DIA);
    if (diff < 0) return false;
    const ciclo = f.periodicidade === "quinzenal" ? 14 : 7;
    return diff % ciclo === 0;
  }
  return true;
}

function renderizarCalendario() {
  if (!$("cal-grade")) return;
  const minhasFiliais = filiaisDoUsuario();
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  $("cal-titulo").innerText = `${NOMES_MESES[calMes]} de ${calAno}`;

  const primeiro = new Date(calAno, calMes, 1);
  const offset = (primeiro.getDay() + 6) % 7;
  const diasNoMes = new Date(calAno, calMes + 1, 0).getDate();

  let html = `<div class="grid grid-cols-7 gap-1 text-center text-[10px] font-extrabold text-slate-400 uppercase mb-1">` +
    ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map(d => `<span>${d}</span>`).join("") +
    `</div><div class="grid grid-cols-7 gap-1">`;

  for (let i = 0; i < offset; i++) html += "<div></div>";

  for (let dia = 1; dia <= diasNoMes; dia++) {
    const date = new Date(calAno, calMes, dia);
    const ehHoje = date.getTime() === hoje.getTime();
    const chips = minhasFiliais
      .filter(f => dataDevidaFilial(f, date))
      .map(f => `<span title="${escapeHtml(f.nome)} — dia de atendimento" class="block text-[9px] font-bold px-1 py-0.5 rounded border bg-blue-50 text-blue-700 border-blue-200">${escapeHtml(f.id)}</span>`)
      .join("");

    const mesmoDia = (d1, d2) => d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth() && d1.getDate() === d2.getDate();
    const nVends = Object.values(vendasCache).filter(v => mesmoDia(new Date(v.data_envio), date)).length;
    const htmlEventos = nVends
      ? `<div class="mt-0.5 text-[9px] font-bold text-indigo-600"><i class="fas fa-box-open mr-0.5"></i>${nVends}</div>`
      : "";

    html += `
      <div class="min-h-[60px] border ${ehHoje ? "border-blue-400 bg-blue-50/40" : "border-slate-200"} rounded-md p-1">
        <span class="text-[10px] font-bold ${ehHoje ? "text-blue-700" : "text-slate-500"}">${dia}</span>
        <div class="flex flex-col gap-0.5 mt-0.5">${chips}</div>
        ${htmlEventos}
      </div>`;
  }
  html += "</div>";
  $("cal-grade").innerHTML = html;
}

/* ---------- Expõe funções usadas nos onclick inline ---------- */
Object.assign(window, {
  alternarAbaAuth, toggleDropdown, toggleSidebarDesktop, toggleMobileMenu,
  mudarAba, atualizarTudo, sairDoSistema,
  abrirModalNovoPedido, fecharModalNovoPedido,
  adicionarLinhaItemVenda, removerLinhaItemVenda,
  aoSelecionarArquivos, removerEvidenciaSelecionada,
  abrirModalDetalheVenda, fecharModalDetalhe, confirmarAjusteLoja,
  baixarEvidenciaVenda, baixarEvidenciaAjuste,
  copiarTexto, filtrarBuscaVendas, mudarMes
});