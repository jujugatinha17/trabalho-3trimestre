(function (global) {
  "use strict";

  const PREFIXO = "biblioteca_ceemti:";
  const LIMITE_VAGAS = 40;
  const HORA_MIN = 8;
  const HORA_MAX = 16;

  /* ---------- Utilitários ---------- */

  function hoje() {
    const d = new Date();
    const mes = String(d.getMonth() + 1).padStart(2, "0");
    const dia = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + mes + "-" + dia;
  }

  function dataValida(texto) {
    if (typeof texto !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
    const [a, m, d] = texto.split("-").map(Number);
    const dt = new Date(a, m - 1, d);
    return dt.getFullYear() === a && dt.getMonth() === m - 1 && dt.getDate() === d;
  }

  function textoLimpo(valor) {
    return typeof valor === "string" ? valor.trim().replace(/\s+/g, " ") : "";
  }

  function gerarSal() {
    if (global.crypto && global.crypto.getRandomValues) {
      const bytes = new Uint8Array(16);
      global.crypto.getRandomValues(bytes);
      return Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
    }
    return Math.random().toString(16).slice(2) + Date.now().toString(16);
  }

  async function gerarHash(senha, sal) {
    const texto = sal + senha;
    if (global.crypto && global.crypto.subtle) {
      const bytes = new TextEncoder().encode(texto);
      const resumo = await global.crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(resumo))
        .map(b => b.toString(16).padStart(2, "0"))
        .join("");
    }
    // Plano B (muito mais fraco) se o navegador não tiver crypto.subtle
    let h = 5381;
    for (let i = 0; i < texto.length; i++) h = ((h << 5) + h) ^ texto.charCodeAt(i);
    return "fraco-" + (h >>> 0).toString(16);
  }

  /* ---------- Motor do banco: classe Tabela ---------- */

  class Tabela {
    constructor(nome) {
      this.nome = nome;
      this.chave = PREFIXO + nome;
    }

    _ler() {
      try {
        const bruto = localStorage.getItem(this.chave);
        if (!bruto) return { proximoId: 1, registros: [] };
        const dados = JSON.parse(bruto);
        if (!dados || !Array.isArray(dados.registros)) throw new Error("formato inválido");
        return dados;
      } catch (erro) {
        console.error("Erro ao ler a tabela " + this.nome + ":", erro);
        return { proximoId: 1, registros: [] };
      }
    }

    _gravar(dados) {
      try {
        localStorage.setItem(this.chave, JSON.stringify(dados));
      } catch (erro) {
        console.error("Erro ao salvar a tabela " + this.nome + ":", erro);
        throw new Error("Não foi possível salvar os dados neste navegador.");
      }
    }

    inserir(registro) {
      const dados = this._ler();
      const novo = Object.assign({ id: dados.proximoId }, registro, {
        criadoEm: new Date().toISOString()
      });
      dados.proximoId += 1;
      dados.registros.push(novo);
      this._gravar(dados);
      return Object.assign({}, novo);
    }

    listar(filtro) {
      const todos = this._ler().registros.map(r => Object.assign({}, r));
      return typeof filtro === "function" ? todos.filter(filtro) : todos;
    }

    buscarPorId(id) {
      return this.listar(r => r.id === Number(id))[0] || null;
    }

    contar(filtro) {
      return this.listar(filtro).length;
    }

    atualizar(id, mudancas) {
      const dados = this._ler();
      const pos = dados.registros.findIndex(r => r.id === Number(id));
      if (pos === -1) return null;
      dados.registros[pos] = Object.assign({}, dados.registros[pos], mudancas, {
        id: dados.registros[pos].id
      });
      this._gravar(dados);
      return Object.assign({}, dados.registros[pos]);
    }

    excluir(id) {
      const dados = this._ler();
      const antes = dados.registros.length;
      dados.registros = dados.registros.filter(r => r.id !== Number(id));
      if (dados.registros.length === antes) return false;
      this._gravar(dados);
      return true;
    }

    limpar() {
      this._gravar({ proximoId: 1, registros: [] });
    }

    _exportar() {
      return this._ler();
    }

    _importar(dados) {
      if (!dados || !Array.isArray(dados.registros) || typeof dados.proximoId !== "number") {
        throw new Error("Arquivo de backup inválido (tabela " + this.nome + ").");
      }
      this._gravar(dados);
    }
  }

  const tabelaUsuarios = new Tabela("usuarios");
  const tabelaReservas = new Tabela("reservas_almoco");
  const tabelaAgendamentos = new Tabela("agendamentos");

  /* ---------- USUÁRIOS (cadastrousuario.html) ---------- */

  function usuarioPublico(u) {
    return { id: u.id, nome: u.nome, turma: u.turma, email: u.email, criadoEm: u.criadoEm };
  }

  async function cadastrarUsuario(dados) {
    const nome = textoLimpo(dados && dados.nome);
    const turma = textoLimpo(dados && dados.turma);
    const email = textoLimpo(dados && dados.email).toLowerCase();
    const senha = dados && typeof dados.senha === "string" ? dados.senha : "";

    if (!nome) throw new Error("Informe o nome.");
    if (!turma) throw new Error("Informe a turma.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("E-mail inválido.");
    if (senha.length < 6) throw new Error("A senha precisa ter pelo menos 6 caracteres.");
    if (tabelaUsuarios.contar(u => u.email === email) > 0) {
      throw new Error("Já existe um usuário com esse e-mail.");
    }

    const sal = gerarSal();
    const senhaHash = await gerarHash(senha, sal);
    return usuarioPublico(tabelaUsuarios.inserir({ nome, turma, email, sal, senhaHash }));
  }

  async function entrar(email, senha) {
    const emailLimpo = textoLimpo(email).toLowerCase();
    const usuario = tabelaUsuarios.listar(u => u.email === emailLimpo)[0];
    const hash = usuario ? await gerarHash(String(senha || ""), usuario.sal) : null;
    if (!usuario || hash !== usuario.senhaHash) throw new Error("E-mail ou senha incorretos.");
    try {
      sessionStorage.setItem(PREFIXO + "sessao", String(usuario.id));
    } catch (erro) {
      console.error("Não foi possível guardar a sessão:", erro);
    }
    return usuarioPublico(usuario);
  }

  function sair() {
    try {
      sessionStorage.removeItem(PREFIXO + "sessao");
    } catch (erro) {
      console.error(erro);
    }
  }

  function usuarioLogado() {
    try {
      const id = sessionStorage.getItem(PREFIXO + "sessao");
      const u = id ? tabelaUsuarios.buscarPorId(id) : null;
      return u ? usuarioPublico(u) : null;
    } catch (erro) {
      return null;
    }
  }

  function listarUsuarios() {
    return tabelaUsuarios.listar().map(usuarioPublico);
  }

  function excluirUsuario(id) {
    return tabelaUsuarios.excluir(id);
  }

  /* ---------- RESERVA DE VAGAS (halmoco.html) ---------- */

  function reservarVaga(nome, data) {
    const nomeLimpo = textoLimpo(nome);
    const dia = data || hoje();
    if (!nomeLimpo) throw new Error("Informe o nome.");
    if (!dataValida(dia)) throw new Error("Data inválida.");
    if (tabelaReservas.contar(r => r.data === dia) >= LIMITE_VAGAS) {
      throw new Error("Todas as " + LIMITE_VAGAS + " vagas já foram preenchidas.");
    }
    const repetido = tabelaReservas.contar(
      r => r.data === dia && r.nome.toLowerCase() === nomeLimpo.toLowerCase()
    );
    if (repetido > 0) throw new Error("Esse nome já tem uma vaga reservada.");
    return tabelaReservas.inserir({ nome: nomeLimpo, data: dia });
  }

  function listarReservas(data) {
    const dia = data || hoje();
    return tabelaReservas.listar(r => r.data === dia).sort((a, b) => a.id - b.id);
  }

  function vagasPreenchidas(data) {
    const dia = data || hoje();
    return tabelaReservas.contar(r => r.data === dia);
  }

  function vagasRestantes(data) {
    return LIMITE_VAGAS - vagasPreenchidas(data);
  }

  function cancelarReserva(id) {
    return tabelaReservas.excluir(id);
  }

  /* ---------- AGENDAMENTOS (agendamento.html) ---------- */

  function agendarHorario(dados) {
    const nome = textoLimpo(dados && dados.nome);
    const assunto = textoLimpo(dados && dados.assunto);
    const data = dados && dados.data;
    const hora = Number(dados && dados.hora);

    if (!nome) throw new Error("Informe o nome.");
    if (!assunto) throw new Error("Informe o assunto.");
    if (!dataValida(data)) throw new Error("Data inválida.");
    if (data < hoje()) throw new Error("Não é possível agendar em uma data que já passou.");
    if (!Number.isInteger(hora) || hora < HORA_MIN || hora > HORA_MAX) {
      throw new Error("A hora precisa ser um número inteiro entre " + HORA_MIN + " e " + HORA_MAX + ".");
    }
    if (tabelaAgendamentos.contar(a => a.data === data && a.hora === hora) > 0) {
      throw new Error("Esse horário já está ocupado.");
    }
    return tabelaAgendamentos.inserir({ nome, assunto, data, hora });
  }

  function listarAgendamentos(data) {
    const lista = tabelaAgendamentos.listar(a => !data || a.data === data);
    return lista.sort((a, b) => (a.data === b.data ? a.hora - b.hora : a.data < b.data ? -1 : 1));
  }

  function horariosLivres(data) {
    const ocupados = tabelaAgendamentos.listar(a => a.data === data).map(a => a.hora);
    const livres = [];
    for (let h = HORA_MIN; h <= HORA_MAX; h++) {
      if (ocupados.indexOf(h) === -1) livres.push(h);
    }
    return livres;
  }

  function cancelarAgendamento(id) {
    return tabelaAgendamentos.excluir(id);
  }

  /* ---------- BACKUP ---------- */

  function exportarBackup() {
    return JSON.stringify({
      versao: 1,
      usuarios: tabelaUsuarios._exportar(),
      reservas_almoco: tabelaReservas._exportar(),
      agendamentos: tabelaAgendamentos._exportar()
    });
  }

  function importarBackup(texto) {
    let dados;
    try {
      dados = JSON.parse(texto);
    } catch (erro) {
      throw new Error("O backup não é um JSON válido.");
    }
    if (!dados || dados.versao !== 1) throw new Error("Versão de backup desconhecida.");
    tabelaUsuarios._importar(dados.usuarios);
    tabelaReservas._importar(dados.reservas_almoco);
    tabelaAgendamentos._importar(dados.agendamentos);
  }

  /* ---------- API pública ---------- */

  global.BancoBiblioteca = {
    LIMITE_VAGAS: LIMITE_VAGAS,
    hoje: hoje,
    // usuários
    cadastrarUsuario: cadastrarUsuario,
    entrar: entrar,
    sair: sair,
    usuarioLogado: usuarioLogado,
    listarUsuarios: listarUsuarios,
    excluirUsuario: excluirUsuario,
    // reserva de vagas
    reservarVaga: reservarVaga,
    listarReservas: listarReservas,
    vagasPreenchidas: vagasPreenchidas,
    vagasRestantes: vagasRestantes,
    cancelarReserva: cancelarReserva,
    // agendamentos
    agendarHorario: agendarHorario,
    listarAgendamentos: listarAgendamentos,
    horariosLivres: horariosLivres,
    cancelarAgendamento: cancelarAgendamento,
    // backup
    exportarBackup: exportarBackup,
    importarBackup: importarBackup
  };
})(window);
