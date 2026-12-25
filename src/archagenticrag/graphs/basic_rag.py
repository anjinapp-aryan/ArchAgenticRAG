"""Basic RAG graph: START -> retrieve -> generate -> END.

The node structure follows the official LangGraph RAG examples (langchain-ai/langgraph,
examples/rag/langgraph_crag.ipynb, MIT): a `retrieve` node calls a retriever and a
`generate` node runs prompt | llm | StrOutputParser over the formatted documents.
Everything after retrieval in that example (grading, rewriting, web search) is left out on purpose.
"""

from __future__ import annotations

from typing import Any, TypedDict

from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph

from archagenticrag.rag.settings import RAGSettings, SettingsError, parse_settings

SYSTEM_PROMPT = (
    "You are a question-answering assistant. Answer the user's question using only the "
    "numbered context passages provided below.\n"
    "- Do not use outside knowledge and do not invent facts.\n"
    "- If the context does not contain the information needed to answer, say clearly that "
    "the provided documents do not contain the answer.\n"
    "- Keep the answer concise.\n\n"
    "Context:\n{context}"
)

PROMPT = ChatPromptTemplate.from_messages([("system", SYSTEM_PROMPT), ("human", "{question}")])


class RAGState(TypedDict, total=False):
    question: str
    documents: list[Document]
    context: str
    answer: str


def format_documents(documents: list[Document]) -> str:
    """Number each passage and label it with its source, so the model can tell passages apart."""
    if not documents:
        return "(no passages retrieved)"
    blocks = []
    for i, doc in enumerate(documents, start=1):
        label = doc.metadata.get("doc_id", "unknown")
        section = doc.metadata.get("section")
        blocks.append(f"[{i}] ({label}{' › ' + section if section else ''})\n{doc.page_content}")
    return "\n\n".join(blocks)


HYBRID_METHOD = "hybrid(dense+bm25,rrf)"


def make_retriever(store: Any, settings: RAGSettings, encoder: Any = None):
    """The ranked retriever below, plus neighbour-window expansion when it is configured."""
    ranked = _ranked_retriever(store, settings, encoder)
    window = settings.retrieval.neighbor_window
    if window is None:
        return ranked

    from langchain_classic.retrievers import ContextualCompressionRetriever

    from archagenticrag.rag.window import NeighborWindow

    expanding = ContextualCompressionRetriever(
        base_compressor=NeighborWindow(client=store.client, collection=store.collection_name, window=window),
        base_retriever=ranked,
    )
    return expanding.with_config(metadata={"retrieval_method": f"neighbor_window={window}", "retrieval_stage": "final"})


def _ranked_retriever(store: Any, settings: RAGSettings, encoder: Any = None):
    """Retriever from the retrieval settings. The baseline is ``similarity`` with ``k=top_k``.

    In hybrid mode (Experiment 02) the store itself runs dense + BM25 and Qdrant RRF; the
    retriever is the same, only labelled so retrieval traces name the method.

    With a reranker (Experiment 03) that retriever fetches ``candidate_k`` chunks and LangChain's
    ``ContextualCompressionRetriever`` reranks them down to ``top_k``, below the graph. Each
    stage is labelled, so the trace separates the candidate ranking from the final one.

    With ``prefetch_k`` each hybrid branch and the RRF result are ``prefetch_k`` deep and the
    first ``top_k`` are kept. The deep stage is labelled ``prefetch``, not ``candidate``, so the
    benchmark does not report it as a reranker's candidate pool.
    """
    if settings.retrieval.fusion == "client_rrf":
        from archagenticrag.rag.fusion import client_rrf_retriever

        retriever = client_rrf_retriever(
            store, settings.retrieval.search_kwargs()["k"], settings.retrieval.dense_weight or 0.5
        )
    else:
        retriever = store.as_retriever(
            search_type=settings.retrieval.search_type, search_kwargs=settings.retrieval.search_kwargs()
        )
    prefetch_k = settings.retrieval.prefetch_k
    if prefetch_k is not None:  # settings allow this only for hybrid without a reranker
        from langchain_classic.retrievers import ContextualCompressionRetriever

        from archagenticrag.rag.rerank import KeepTopN

        cut = ContextualCompressionRetriever(
            base_compressor=KeepTopN(top_n=settings.retrieval.top_k),
            base_retriever=retriever.with_config(metadata={"retrieval_method": HYBRID_METHOD, "retrieval_stage": "prefetch"}),
        )
        return cut.with_config(metadata={"retrieval_method": f"{HYBRID_METHOD} prefetch={prefetch_k}", "retrieval_stage": "final"})
    if settings.reranker is None:
        if settings.retrieval.mode == "hybrid":
            return retriever.with_config(metadata={"retrieval_method": HYBRID_METHOD})
        return retriever

    from langchain_classic.retrievers import ContextualCompressionRetriever

    from archagenticrag.rag.rerank import FastEmbedRerank, make_encoder

    method = HYBRID_METHOD if settings.retrieval.mode == "hybrid" else "dense"
    compressor = FastEmbedRerank(
        encoder=encoder if encoder is not None else make_encoder(settings.reranker.model), top_n=settings.retrieval.top_k
    )
    reranking = ContextualCompressionRetriever(
        base_compressor=compressor,
        base_retriever=retriever.with_config(metadata={"retrieval_method": method, "retrieval_stage": "candidate"}),
    )
    return reranking.with_config(metadata={"retrieval_method": f"rerank({settings.reranker.model})", "retrieval_stage": "final"})


def build_graph(
    system: dict[str, Any],
    *,
    client: Any = None,
    embeddings: Embeddings | None = None,
    llm: BaseChatModel | None = None,
    sparse_embeddings: Any = None,
    encoder: Any = None,
):
    """Build the Basic RAG graph from the `system` config section.

    With ``system.retrieval.mode: hybrid`` (Experiment 02) the same graph reads a hybrid
    collection; nothing else changes. With ``system.reranker`` (Experiment 03) its retriever also
    reranks. ``sparse_embeddings`` and the cross-``encoder`` can be injected (tests).

    ``client``, ``embeddings`` and ``llm`` can be injected (tests); by default they are
    built from the settings: a Qdrant server client, FastEmbed embeddings, and a chat model
    from the configured provider. The returned compiled graph carries ``eval_metadata``
    describing the index it reads from, for the evaluation run manifest.
    """
    from archagenticrag.providers import chat_model
    from archagenticrag.rag.vector_store import make_client, make_embeddings, open_store

    settings: RAGSettings = parse_settings(system)
    if settings.decomposition is not None:
        raise SettingsError(
            "system.decomposition is set: use archagenticrag.graphs.decompose_rag:build_graph for Phase 3.1"
        )
    client = client if client is not None else make_client(settings.retrieval.qdrant)
    embeddings = embeddings if embeddings is not None else make_embeddings(settings.embedding)
    llm = llm if llm is not None else chat_model(
        settings.generator.provider,
        settings.generator.model,
        settings.generator.temperature,
        strategy=settings.provider_strategy,
    )

    store, index_meta = open_store(client, settings, embeddings, sparse_embeddings)
    retriever = make_retriever(store, settings, encoder)
    answer_chain = PROMPT | llm | StrOutputParser()

    def retrieve(state: RAGState, config: RunnableConfig) -> RAGState:
        documents = retriever.invoke(state["question"], config=config)
        return {"documents": documents, "context": format_documents(documents)}

    def generate(state: RAGState, config: RunnableConfig) -> RAGState:
        answer = answer_chain.invoke({"context": state["context"], "question": state["question"]}, config=config)
        return {"answer": answer}

    builder = StateGraph(RAGState)
    builder.add_node("retrieve", retrieve)
    builder.add_node("generate", generate)
    builder.add_edge(START, "retrieve")
    builder.add_edge("retrieve", "generate")
    builder.add_edge("generate", END)
    graph = builder.compile(name="basic_rag")
    graph.eval_metadata = {"graph": "basic_rag", "index": index_meta, "prompt": SYSTEM_PROMPT}
    if settings.reranker is not None:
        graph.eval_metadata["reranker"] = {**settings.reranker.model_dump(), "candidate_k": settings.retrieval.candidate_k}
    return graph
